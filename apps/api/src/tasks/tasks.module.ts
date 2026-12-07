import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TasksController } from './tasks.controller.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'agent-tasks',
    }),
  ],
  controllers: [TasksController],
})
export class TasksModule {}
