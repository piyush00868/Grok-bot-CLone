
import 'dotenv/config';
import { Queue } from 'bullmq';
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

const queue = new Queue('agent-tasks', {
  connection: {
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6379),
  },
});

const executionId = 'ce7e12eb-55cf-4b60-8cf3-7137715ddd36';

try {
  const execution = await prisma.taskExecution.findUnique({
    where: { id: executionId },
  });

  if (!execution || execution.status !== 'COMPLETED') {
    throw new Error('Execution is missing or is not COMPLETED');
  }

  const job = await queue.getJob(execution.jobId);

  if (!job) {
    throw new Error('Original BullMQ job not found');
  }

  const state = await job.getState();

  if (state !== 'completed') {
    throw new Error(`Expected completed job, got: ${state}`);
  }

  const jobName = job.name;
  const jobData = job.data;
  const jobId = execution.jobId;

  await job.remove();

  await queue.add(jobName, jobData, {
    jobId,
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: 100,
    removeOnFail: 500,
  });

  console.log('Duplicate job requeued:', jobId);
} finally {
  await queue.close();
  await prisma.$disconnect();
}
