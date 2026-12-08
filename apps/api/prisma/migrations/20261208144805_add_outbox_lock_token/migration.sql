-- AlterTable
ALTER TABLE "OutboxEvent" ADD COLUMN     "lockToken" UUID;
