import { Controller, Get, Post } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Controller('tasks')
export class TasksController {
  constructor(
    @InjectQueue('agent-tasks')
    private readonly taskQueue: Queue,
  ) {}

  @Post('test')
  async createTestJob() {
    const job = await this.taskQueue.add(
      'connectivity-check',
      {
        message: 'Hello from our AI agent platform!',
        createdAt: new Date().toISOString(),
        simulateFailure:true, // Set to true to simulate a failure
      },
      {
        attempts: 3, // Number of retry attempts
        backoff: {
          type: 'exponential', // Use exponential backoff strategy
          delay: 2000, // Initial delay in milliseconds
        },
        removeOnComplete:100, // Remove job from queue after completion
        removeOnFail: 500, // Remove job from queue after failure
        },
      
    );

    return {
      success: true,
      message: 'Job successfully added to Redis queue',
      jobId: job.id,
    };
  }

  @Get('health')
  async checkQueue() {
    const counts = await this.taskQueue.getJobCounts();

    return {
      status: 'connected',
      queue: 'agent-tasks',
      counts,
    };
  }
}
