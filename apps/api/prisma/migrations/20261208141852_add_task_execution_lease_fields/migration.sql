-- AlterTable
ALTER TABLE "TaskExecution" ADD COLUMN     "lockToken" UUID,
ADD COLUMN     "lockedAt" TIMESTAMP(3);
