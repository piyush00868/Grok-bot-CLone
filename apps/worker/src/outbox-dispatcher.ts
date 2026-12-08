import { Queue } from "bullmq";
import { PrismaClient } from "../../api/src/generated/prisma/client.js";
const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 1;
const LOCK_TIMEOUT_SECONDS = 60;
const HEARTBEAT_INTERVAL_MS = 20_000;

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

function startOutboxLeaseHeartbeat(prisma: PrismaClient, event: OutboxEvent) {
  let leaseLost = false;
  let stopped = false;
  let heartbeatInFlight: Promise<void> | null = null;
  let stopPromise: Promise<boolean> | null = null;

  const timer = setInterval(() => {
    if (stopped || leaseLost || heartbeatInFlight) {
      return;
    }

    heartbeatInFlight = (async () => {
      try {
        const renewal = await prisma.outboxEvent.updateMany({
          where: {
            id: event.id,
            lockToken: event.lockToken,
            status: "PROCESSING",
          },
          data: {
            lockedAt: new Date(),
          },
        });

        if (renewal.count !== 1) {
          leaseLost = true;

          console.error(`Lost lease for outbox event ${event.id}`);
        }
      } catch (error) {
        leaseLost = true;

        console.error(`Heartbeat failed for outbox event ${event.id}:`, error);
      }
    })().finally(() => {
      heartbeatInFlight = null;
    });
  }, HEARTBEAT_INTERVAL_MS);

  timer.unref();

  return {
    isLeaseLost: () => leaseLost,

    stop: async (): Promise<boolean> => {
      if (!stopPromise) {
        stopped = true;
        clearInterval(timer);

        stopPromise = (async () => {
          if (heartbeatInFlight) {
            await heartbeatInFlight;
          }

          return leaseLost;
        })();
      }

      return stopPromise;
    },
  };
}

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
    const heartbeat = startOutboxLeaseHeartbeat(prisma, event);
    try {
      if (event.eventType !== "TASK_CREATED") {
        throw new Error(`Unsupported event type: ${event.eventType}`);
      }

      const payload = event.payload;

      if (!payload.jobId || !payload.executionId || !payload.taskName) {
        throw new Error("Invalid TASK_CREATED payload");
      }

      const ownership = await prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          lockToken: event.lockToken,
          status: "PROCESSING",
        },
        data: {
          lockedAt: new Date(),
        },
      });

      if (ownership.count !== 1 || heartbeat.isLeaseLost()) {
        throw new Error("Outbox lease lost before publishing");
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
      } else {
        console.log(`Outbox event ${event.id} published successfully`);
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
    } finally {
      const leaseLost = await heartbeat.stop();

      if (leaseLost) {
        console.warn(`Dispatcher lost ownership of event ${event.id}`);
      }
    }
  }

  return events.length;
}
