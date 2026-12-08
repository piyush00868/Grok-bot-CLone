import { Queue } from "bullmq";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "../../api/src/generated/prisma/client.js";
const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 10;
const LOCK_TIMEOUT_SECONDS = 60;

type OutboxEvent = {
  id: string;
  eventType: string;
  aggregateId: string;
  payload: {
    jobId: string;
    executionId: string;
    taskName: string;
    [key: string]: unknown;
  };
  attempts: number;
  lockToken: string;
};

export async function dispatchPendingEvents(
  prisma: PrismaClient,
  queue: Queue,
) {
  // Atomically claim pending or abandoned events.
  const events = await prisma.$queryRaw<OutboxEvent[]>`
    WITH candidates AS (
      SELECT "id"
      FROM "OutboxEvent"
      WHERE (
        "status" = 'PENDING'
        AND "availableAt" <= NOW()
      )
      OR (
        "status" = 'PROCESSING'
        AND "lockedAt" < NOW() - (${LOCK_TIMEOUT_SECONDS} * INTERVAL '1 second')
      )
      ORDER BY "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${BATCH_SIZE}
    )
    UPDATE "OutboxEvent" AS event
    SET
      "status" = 'PROCESSING',
      "lockedAt" = NOW(),
      "lockToken" = gen_random_uuid(),
      "attempts" = event."attempts" + 1,
      "updatedAt" = NOW()
    FROM candidates
    WHERE event."id" = candidates."id"
    RETURNING
      event."id",
      event."eventType",
      event."aggregateId",
      event."payload",
      event."attempts",
      event."lockToken";
  `;

  for (const event of events) {
    try {
      if (event.eventType !== "TASK_CREATED") {
        throw new Error(`Unsupported event type: ${event.eventType}`);
      }

      const payload = event.payload;

      if (!payload.jobId || !payload.executionId || !payload.taskName) {
        throw new Error("Invalid TASK_CREATED payload");
      }

      await queue.add(payload.taskName, payload, {
        jobId: payload.jobId,
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 2000,
        },
        removeOnComplete: 100,
        removeOnFail: 500,
      });
      const published = await prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          lockToken: event.lockToken,
          status: "PROCESSING",
        },
        data: {
          status: "PUBLISHED",
          publishedAt: new Date(),
          lockedAt: null,
          lockToken: null,
          lastError: null,
        },
      });

      if (published.count !== 1) {
        console.warn(
          `Lost ownership of outbox event ${event.id}; cannot mark it PUBLISHED`,
        );
      }

      console.log(`Outbox event ${event.id} published successfully`);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      const permanentlyFailed = event.attempts >= MAX_ATTEMPTS;

      const retryDelay = Math.min(1000 * 2 ** event.attempts, 60000);
      const failed = await prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          lockToken: event.lockToken,
          status: "PROCESSING",
        },
        data: {
          status: permanentlyFailed ? "FAILED" : "PENDING",
          availableAt: permanentlyFailed
            ? new Date()
            : new Date(Date.now() + retryDelay),
          lockedAt: null,
          lockToken: null,
          lastError: errorMessage,
        },
      });

      if (failed.count !== 1) {
        console.warn(
          `Lost ownership of outbox event ${event.id}; cannot update failure state`,
        );
      }

      console.error(
        `Outbox event ${event.id} failed on attempt ${event.attempts}:`,
        errorMessage,
      );
    }
  }

  return events.length;
}
