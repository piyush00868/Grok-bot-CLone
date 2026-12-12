import dotenv from "dotenv";
import { resolve } from "node:path";
dotenv.config({
  path: resolve(process.cwd(), "../api/.env"),
});
import { dispatchPendingEvents } from "./outbox-dispatcher.js";
import { Worker, Queue } from "bullmq";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
const prismaClientPath = "../../api/src/generated/prisma/client.js";
const { PrismaClient } = await import(prismaClientPath);

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not configured");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

const QUEUE_NAME = "agent-tasks";

const queue = new Queue(QUEUE_NAME, {
  connection: {
    host: process.env.REDIS_HOST ?? "127.0.0.1",
    port: Number(process.env.REDIS_PORT ?? 6379),
  },
});

let dispatcherRunning = false;

async function runDispatcher() {
  if (dispatcherRunning) return;

  dispatcherRunning = true;

  try {
    const count = await dispatchPendingEvents(prisma, queue);

    if (count > 0) {
      console.log(`Dispatched ${count} outbox event(s)`);
    }
  } catch (error) {
    console.error("Outbox dispatcher error:", error);
  } finally {
    dispatcherRunning = false;
  }
}

const dispatcherInterval = setInterval(() => {
  void runDispatcher();
}, 3000);

void runDispatcher();

const LEASE_DURATION_MS = 60_000;
const HEARTBEAT_INTERVAL_MS = 1_000;
function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Task cancellation requested"));
      return;
    }

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      reject(new Error("Task cancellation requested"));
    }

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const worker = new Worker(
  QUEUE_NAME,

  async (job) => {
    console.log("WORKER PROCESSOR ENTERED:", {
      jobId: job.id,
      attempt: job.attemptsMade + 1,
      pid: process.pid,
    });
    const executionId = job.data.executionId as string;

    if (!executionId) {
      throw new Error("Missing executionId in job data");
    }

    const existingExecution = await prisma.taskExecution.findUnique({
      where: { id: executionId },
    });

    if (!existingExecution) {
      throw new Error(`Execution ${executionId} not found`);
    }

    if (
      existingExecution.jobId !== String(job.id) ||
      existingExecution.queueName !== QUEUE_NAME
    ) {
      throw new Error("Job ID or queue name does not match execution record");
    }

    // Terminal-state idempotency checks
    if (existingExecution.status === "COMPLETED") {
      console.log(`Skipping already completed execution: ${executionId}`);
      return existingExecution.output ?? { success: true, skipped: true };
    }

    if (existingExecution.status === "FAILED") {
      console.log(`Skipping permanently failed execution: ${executionId}`);
      return {
        success: false,
        skipped: true,
        reason: "Execution already failed",
      };
    }

    if (existingExecution.status === "CANCELLED") {
      console.log(`Skipping cancelled execution: ${executionId}`);

      return {
        success: false,
        cancelled: true,
        skipped: true,
        reason: "Execution was cancelled before processing",
      };
    }

    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 1;

    // Generate a unique ownership token for this attempt.
    const lockToken = randomUUID();
    const now = new Date();
    const expiredBefore = new Date(now.getTime() - LEASE_DURATION_MS);

    // Atomic claim: only one worker can acquire this execution.
    const claim = await prisma.taskExecution.updateMany({
      where: {
        id: executionId,
        jobId: String(job.id),
        queueName: QUEUE_NAME,
        OR: [
          { status: "PENDING" },
          {
            status: "PROCESSING",
            OR: [{ lockedAt: null }, { lockedAt: { lt: expiredBefore } }],
          },
        ],
      },
      data: {
        status: "PROCESSING",
        attempts: attempt,
        startedAt: attempt === 1 ? now : undefined,
        error: null,
        lockedAt: now,
        lockToken,
      },
    });

    if (claim.count !== 1) {
      const latest = await prisma.taskExecution.findUnique({
        where: { id: executionId },
      });

      if (latest?.status === "COMPLETED") {
        return latest.output ?? { success: true, skipped: true };
      }

      if (latest?.status === "FAILED") {
        return {
          success: false,
          skipped: true,
          reason: "Execution already failed",
        };
      }

      if (latest?.status === "CANCELLED") {
        return {
          success: false,
          cancelled: true,
          skipped: true,
          reason: "Execution was cancelled",
        };
      }

      throw new Error(
        `Execution ${executionId} is currently claimed by another worker`,
      );
    }

    console.log(`Claimed job ${job.id} | Attempt ${attempt}/${maxAttempts}`);

    let leaseLost = false;
    let cancellationRequested = false;
    const abortController = new AbortController();

    // Keep the lease alive while the task is running.
    const heartbeat = setInterval(async () => {
      try {
        const renewal = await prisma.taskExecution.updateMany({
          where: {
            id: executionId,
            lockToken,
            status: "PROCESSING",
          },
          data: {
            lockedAt: new Date(),
          },
        });

        if (renewal.count !== 1) {
          const latest = await prisma.taskExecution.findUnique({
            where: { id: executionId },
            select: {
              status: true,
              lockToken: true,
            },
          });

          if (
            latest?.status === "CANCEL_REQUESTED" &&
            latest.lockToken === lockToken
          ) {
            cancellationRequested = true;

            console.log(`Cancellation detected for execution ${executionId}`);

            abortController.abort();
          } else {
            leaseLost = true;
            console.error(`Lease lost for execution ${executionId}`);
          }
        }
      } catch (error) {
        console.error("Lease heartbeat failed:", error);
      }
    }, HEARTBEAT_INTERVAL_MS);

    try {
      if (job.data.simulateFailure && job.attemptsMade < 2) {
        throw new Error(`Simulated failure on attempt ${attempt}`);
      }

      console.log("Starting 30-second task delay:", {
        executionId,
        pid: process.pid,
        delayMs: 30_000,
      });

      await abortableDelay(30_000, abortController.signal);

      console.log("30-second task delay finished:", executionId);
      if (leaseLost) {
        throw new Error("Worker lost execution lease");
      }

      const output = {
        success: true,
        processedAt: new Date().toISOString(),
      };

      // Only the current owner can complete the execution.
      const completion = await prisma.taskExecution.updateMany({
        where: {
          id: executionId,
          lockToken,
          status: "PROCESSING",
        },
        data: {
          status: "COMPLETED",
          attempts: attempt,
          output,
          error: null,
          completedAt: new Date(),
          lockedAt: null,
          lockToken: null,
        },
      });

      if (completion.count !== 1) {
        const latest = await prisma.taskExecution.findUnique({
          where: { id: executionId },
          select: {
            status: true,
            lockToken: true,
          },
        });

        if (
          latest?.status === "CANCEL_REQUESTED" &&
          latest.lockToken === lockToken
        ) {
          cancellationRequested = true;
          abortController.abort();

          throw new Error("Task cancellation requested");
        }

        throw new Error("Could not complete execution: lease ownership lost");
      }

      console.log(`Job ${job.id} completed!`);

      return output;
    } catch (error) {
      if (cancellationRequested) {
        const cancelled = await prisma.taskExecution.updateMany({
          where: {
            id: executionId,
            lockToken,
            status: "CANCEL_REQUESTED",
          },
          data: {
            status: "CANCELLED",
            completedAt: new Date(),
            error: null,
            lockedAt: null,
            lockToken: null,
          },
        });

        if (cancelled.count === 1) {
          console.log(`Job ${job.id} cancelled successfully`);

          return {
            success: false,
            cancelled: true,
          };
        }

        throw new Error("Could not finalize cancellation: ownership changed");
      }
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      const permanentlyFailed = attempt >= maxAttempts;

      // Release only if this worker still owns the execution.
      const release = await prisma.taskExecution.updateMany({
        where: {
          id: executionId,
          lockToken,
          status: "PROCESSING",
        },
        data: {
          status: permanentlyFailed ? "FAILED" : "PENDING",
          attempts: attempt,
          error: errorMessage,
          completedAt: permanentlyFailed ? new Date() : null,
          lockedAt: null,
          lockToken: null,
        },
      });

      if (release.count === 0) {
        console.warn(
          `Execution ${executionId} was no longer owned by this worker`,
        );
      }

      throw error;
    } finally {
      clearInterval(heartbeat);
    }
  },
  {
    connection: {
      host: process.env.REDIS_HOST ?? "127.0.0.1",
      port: Number(process.env.REDIS_PORT ?? 6379),
    },
    concurrency: 5,
  },
);

worker.on("completed", (job, result) => {
  console.log(`Job ${job.id} completed:`, result);
});

worker.on("failed", (job, error) => {
  console.error(`Job ${job?.id} failed:`, error.message);
});

worker.on("error", (error) => {
  console.error("Worker error:", error);
});

console.log(`Worker listening to queue: ${QUEUE_NAME}`);

console.log(`Worker PID: ${process.pid}`);

async function shutdown() {
  console.log("Shutting down worker...");

  clearInterval(dispatcherInterval);

  await worker.close();
  await queue.close();
  await prisma.$disconnect();

  console.log("Worker shut down successfully");

  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
