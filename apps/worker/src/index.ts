import { Worker } from "bullmq";

const QUEUE_NAME = "agent-tasks";

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 1;

    console.log(`Processing job ${job.id} | Attempt ${attempt}/${maxAttempts}`);

    // Simulate temporary failures for testing retries
    if (job.data.simulateFailure && job.attemptsMade < 2) {
      throw new Error(`Simulated failure on attempt ${attempt}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));

    console.log(`Job ${job.id} completed!`);

    return {
      success: true,
      processedAt: new Date().toISOString(),
    };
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
  console.log(`Job ${job.id} completed successfully:`, result);
});

worker.on("failed", (job, error) => {
  console.error(`Job ${job?.id} failed:`, error.message);
});

worker.on("error", (error) => {
  console.error("Worker error:", error);
});

console.log(`Worker listening to queue: ${QUEUE_NAME}`);
