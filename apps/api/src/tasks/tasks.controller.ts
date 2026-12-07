import { randomUUID } from 'node:crypto';
import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  BadRequestException,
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

  @Get('executions')
  async getExecutions(
    @Query('page') page = '1',
    @Query('limit') limit = '10',
    @Query('status') status?: string,
  ) {
    const pageNumber = Number(page);
    const limitNumber = Number(limit);

    if (
      !Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      !Number.isInteger(limitNumber) ||
      limitNumber < 1 ||
      limitNumber > 100
    ) {
      throw new BadRequestException('Invalid pagination parameters');
    }

    const allowedStatuses = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'];

    if (status && !allowedStatuses.includes(status)) {
      throw new BadRequestException('Invalid execution status');
    }

    const skip = (pageNumber - 1) * limitNumber;

    const where = status
      ? { status: status as 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' }
      : {};

    const [executions, total] = await Promise.all([
      this.prisma.taskExecution.findMany({
        where,
        skip,
        take: limitNumber,
        orderBy: {
          createdAt: 'desc',
        },
      }),

      this.prisma.taskExecution.count({ where }),
    ]);

    return {
      data: executions,
      pagination: {
        page: pageNumber,
        limit: limitNumber,
        total,
        totalPages: Math.ceil(total / limitNumber),
      },
    };
  }

  @Get('executions/:id/queue-state')
  async getExecutionQueueState(@Param('id') id: string) {
    const execution = await this.prisma.taskExecution.findUnique({
      where: { id },
    });

    if (!execution) {
      throw new NotFoundException('Execution not found');
    }

    const job = await this.taskQueue.getJob(execution.jobId);

    if (!job) {
      return {
        executionId: execution.id,
        jobId: execution.jobId,
        jobExists: false,
        queueState: 'NOT_FOUND',
      };
    }

    const state = await job.getState();

    return {
      executionId: execution.id,
      jobId: execution.jobId,
      jobExists: true,
      queueState: state,
      attemptsMade: job.attemptsMade,
      returnvalue: job.returnvalue ?? null,
      failedReason: job.failedReason ?? null,
    };
  }

  @Post('executions/:id/reconcile')
  async reconcileExecution(@Param('id') id: string) {
    const execution = await this.prisma.taskExecution.findUnique({
      where: { id },
    });

    if (!execution) {
      throw new NotFoundException('Execution not found');
    }

    const job = await this.taskQueue.getJob(execution.jobId);

    if (!job) {
      return {
        reconciled: false,
        message: 'BullMQ job no longer exists',
      };
    }

    const state = await job.getState();

    if (state !== 'completed') {
      return {
        reconciled: false,
        queueState: state,
        message: 'Only completed jobs are reconciled by this endpoint',
      };
    }

    const updated = await this.prisma.taskExecution.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        attempts: job.attemptsMade,
        output: job.returnvalue,
        error: null,
        completedAt: job.finishedOn ? new Date(job.finishedOn) : new Date(),
        ...(job.processedOn ? { startedAt: new Date(job.processedOn) } : {}),
      },
    });

    return {
      reconciled: true,
      execution: updated,
    };
  }
}
