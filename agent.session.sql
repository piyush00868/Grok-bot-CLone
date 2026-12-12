INSERT INTO "OutboxEvent" (
    "id",
    "eventType",
    "aggregateId",
    "payload",
    "status",
    "attempts",
    "availableAt",
    "createdAt",
    "updatedAt"
  )
VALUES (
    gen_random_uuid(),
    'TASK_CREATED',
    gen_random_uuid(),
    jsonb_build_object(
      'jobId',
      gen_random_uuid()::text,
      'executionId',
      gen_random_uuid()::text,
      'taskName',
      'connectivity-check',
      'message',
      'Crash recovery test'
    ),
    'PENDING',
    0,
    NOW(),
    NOW(),
    NOW()
  )
RETURNING *;
SELECT "id",
  "status",
  "attempts",
  "lockedAt",
  "lockToken"
FROM "OutboxEvent"
WHERE "id" = 'bb1457a9-8282-49f1-95ba-67a4cad7af6e';
BEGIN;
-- Create the TaskExecution expected by the worker.
INSERT INTO "TaskExecution" (
    "id",
    "jobId",
    "queueName",
    "taskName",
    "status",
    "attempts",
    "input",
    "createdAt",
    "updatedAt"
  )
VALUES (
    'f15c4d0b-4121-4abc-aa1a-718ae9828e45',
    'c2142110-1741-4334-ba54-ad19a14d5ee0',
    'agent-tasks',
    'connectivity-check',
    'PENDING',
    0,
    '{"message":"Crash recovery test"}'::jsonb,
    NOW(),
    NOW()
  );
-- Link the outbox event to that execution.
UPDATE "OutboxEvent"
SET "aggregateId" = 'f15c4d0b-4121-4abc-aa1a-718ae9828e45',
  "status" = 'PROCESSING',
  "attempts" = 1,
  "lockedAt" = NOW() - INTERVAL '61 seconds',
  "lockToken" = gen_random_uuid(),
  "updatedAt" = NOW()
WHERE "id" = 'bb1457a9-8282-49f1-95ba-67a4cad7af6e';
COMMIT;
SELECT "jobId",
  "status",
  "attempts",
  "output",
  "error"
FROM "TaskExecution"
WHERE "id" = 'f15c4d0b-4121-4abc-aa1a-718ae9828e45';
SELECT "id",
  "jobId",
  "status",
  "attempts"
FROM "TaskExecution"
WHERE "id" = 'f15c4d0b-4121-4abc-aa1a-718ae9828e45';

SELECT
  "JobId",
  "aggregateId",
  "status",
  "attempts"
FROM "OutboxEvent"
WHERE "id" = 'bb1457a9-8282-49f1-95ba-67a4cad7af6e';

SELECT
  "jobId",
  "status",
  "attempts",
  "output",
  "error"
FROM "TaskExecution"
WHERE "id" = 'f15c4d0b-4121-4abc-aa1a-718ae9828e45';

SELECT
  "id",
  "jobId",
  "status",
  "attempts"
FROM "TaskExecution"
WHERE "id" = 'f15c4d0b-4121-4abc-aa1a-718ae9828e45';