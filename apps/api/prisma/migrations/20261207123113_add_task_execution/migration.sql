-- CreateEnum
CREATE TYPE "TaskExecutionStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "TaskExecution" (
    "id" UUID NOT NULL,
    "jobId" TEXT NOT NULL,
    "queueName" TEXT NOT NULL DEFAULT 'agent-tasks',
    "taskName" TEXT NOT NULL,
    "status" "TaskExecutionStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskExecution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TaskExecution_status_idx" ON "TaskExecution"("status");

-- CreateIndex
CREATE INDEX "TaskExecution_createdAt_idx" ON "TaskExecution"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TaskExecution_queueName_jobId_key" ON "TaskExecution"("queueName", "jobId");
