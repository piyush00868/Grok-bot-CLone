import { randomUUID } from 'node:crypto';
import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  BadRequestException,
  NotFoundException,
  ConflictException,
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

    const result = await this.prisma.$transaction(async (tx) => {
      const execution = await tx.taskExecution.create({
        data: {
          jobId,
          taskName: 'connectivity-check',
          input,
        },
      });

      const outboxEvent = await tx.outboxEvent.create({
        data: {
          eventType: 'TASK_CREATED',
          aggregateId: execution.id,
          payload: {
            jobId,
            executionId: execution.id,
            taskName: 'connectivity-check',
            ...input,
          },
        },
      });

      return {
        execution,
        outboxEvent,
      };
    });

    return {
      success: true,
      message: 'Task and outbox event created successfully',
      jobId,
      executionId: result.execution.id,
      outboxEventId: result.outboxEvent.id,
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

  @Post('executions/:id/cancel')
  async cancelExecution(@Param('id') id: string) {
    const execution = await this.prisma.taskExecution.findUnique({
      where: { id },
    });

    if (!execution) {
      throw new NotFoundException('Task execution not found');
    }

    if (
      execution.status === 'COMPLETED' ||
      execution.status === 'FAILED' ||
      execution.status === 'CANCELLED'
    ) {
      throw new ConflictException(
        `Cannot cancel an execution with status ${execution.status}`,
      );
    }

    if (execution.status === 'CANCEL_REQUESTED') {
      return {
        success: true,
        message: 'Cancellation has already been requested',
        executionId: id,
        status: 'CANCEL_REQUESTED',
      };
    }

    const newStatus =
      execution.status === 'PENDING' ? 'CANCELLED' : 'CANCEL_REQUESTED';

    const result = await this.prisma.taskExecution.updateMany({
      where: {
        id,
        status: execution.status,
      },
      data: {
        status: newStatus,
        ...(newStatus === 'CANCELLED'
          ? {
              completedAt: new Date(),
              lockedAt: null,
              lockToken: null,
            }
          : {}),
      },
    });

    if (result.count !== 1) {
      throw new ConflictException(
        'Execution state changed. Please fetch the latest execution and retry.',
      );
    }

    return {
      success: true,
      message:
        newStatus === 'CANCELLED'
          ? 'Pending execution cancelled successfully'
          : 'Cancellation requested successfully',
      executionId: id,
      status: newStatus,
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
