import { randomUUID } from 'node:crypto';
import {
  Controller,
  Get,
  Post,
  Param,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('tasks')
export class TasksController {
  constructor(
    @InjectQueue('agent-tasks')
    private readonly taskQueue: Queue,
    private readonly prisma: PrismaService,
  ) {}

  @Post('test')
  async createTestJob() {
    const jobId = randomUUID();

    const input = {
      message: 'Hello from our AI agent platform!',
      createdAt: new Date().toISOString(),
      simulateFailure: true,
    };

    // 1. Create a permanent execution record
    const execution = await this.prisma.taskExecution.create({
      data: {
        jobId,
        taskName: 'connectivity-check',
        input,
      },
    });

    try {
      // 2. Add the job to BullMQ
      const job = await this.taskQueue.add(
        'connectivity-check',
        {
          ...input,
          executionId: execution.id,
        },
        {
          jobId,
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      );

      return {
        success: true,
        message: 'Job added successfully',
        jobId: job.id,
        executionId: execution.id,
      };
    } catch (error) {
      // 3. Record queue submission failure
      await this.prisma.taskExecution.update({
        where: { id: execution.id },
        data: {
          status: 'FAILED',
          error: error instanceof Error ? error.message : String(error),
          completedAt: new Date(),
        },
      });

      throw error;
    }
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

  @Get('executions/:id')
  async getExecution(@Param('id') id: string) {
    const execution = await this.prisma.taskExecution.findUnique({
      where: {
        id,
      },
    });

    if (!execution) {
      throw new NotFoundException('Task execution not found');
    }

    return execution;
  }
}
