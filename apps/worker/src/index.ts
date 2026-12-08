import 'dotenv/config';
import { dispatchPendingEvents } from './outbox-dispatcher.js';
import { Worker, Queue } from 'bullmq';
import { PrismaPg } from '@prisma/adapter-pg';
const prismaClientPath = '../../api/src/generated/prisma/client.js';
const { PrismaClient } = await import(prismaClientPath);


const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not configured');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

const QUEUE_NAME = 'agent-tasks';

const queue = new Queue(QUEUE_NAME, {
  connection: {
    host: process.env.REDIS_HOST ?? '127.0.0.1',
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
    console.error('Outbox dispatcher error:', error);
  } finally {
    dispatcherRunning = false;
  }
}

const dispatcherInterval = setInterval(() => {
  void runDispatcher();
}, 3000);

void runDispatcher();

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    const executionId = job.data.executionId as string;

    if (!executionId) {
      throw new Error('Missing executionId in job data');
    }

    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 1;

    console.log(`Processing job ${job.id} | Attempt ${attempt}/${maxAttempts}`);

    // Mark execution as processing
    await prisma.taskExecution.update({
      where: { id: executionId },
      data: {
        status: 'PROCESSING',
        attempts: attempt,
        startedAt: attempt === 1 ? new Date() : undefined,
        error: null,
      },
    });

    try {
      // Simulate temporary failures
      if (job.data.simulateFailure && job.attemptsMade < 2) {
        throw new Error(`Simulated failure on attempt ${attempt}`);
      }

      await new Promise((resolve) => setTimeout(resolve, 2000));

      const output = {
        success: true,
        processedAt: new Date().toISOString(),
      };

      // Save successful execution
      await prisma.taskExecution.update({
        where: { id: executionId },
        data: {
          status: 'COMPLETED',
          attempts: attempt,
          output,
          error: null,
          completedAt: new Date(),
        },
      });

      console.log(`Job ${job.id} completed!`);

      return output;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      const permanentlyFailed = attempt >= maxAttempts;

      // Save failure or mark as pending for retry
      await prisma.taskExecution.update({
        where: { id: executionId },
        data: {
          status: permanentlyFailed ? 'FAILED' : 'PENDING',
          attempts: attempt,
          error: errorMessage,
          completedAt: permanentlyFailed ? new Date() : null,
        },
      });

      throw error;
    }
  },
  {
    connection: {
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
    },
    concurrency: 5,
  },
);

worker.on('completed', (job, result) => {
  console.log(`Job ${job.id} completed:`, result);
});

worker.on('failed', (job, error) => {
  console.error(`Job ${job?.id} failed:`, error.message);
});

worker.on('error', (error) => {
  console.error('Worker error:', error);
});

console.log(`Worker listening to queue: ${QUEUE_NAME}`);

async function shutdown() {
  console.log('Shutting down worker...');

  clearInterval(dispatcherInterval);

  await worker.close();
  await queue.close();
  await prisma.$disconnect();

  console.log('Worker shut down successfully');

  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
