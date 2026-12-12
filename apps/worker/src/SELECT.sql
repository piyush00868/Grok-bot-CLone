SELECT
  "status",
  "attempts",
  "output",
  "error",
  "lockedAt",
  "lockToken"
FROM "TaskExecution"
WHERE "id" = 'cc3d2397-2819-4283-ad90-14c22248319d';

SELECT
  "status",
  "attempts",
  "publishedAt",
  "lockedAt",
  "lockToken"
FROM "OutboxEvent"
WHERE "id" = 'f362fb4c-b087-499b-8d8d-101fc6d389fd';

SELECT
  "id",
  "eventType",
  "status",
  "createdAt"
FROM "OutboxEvent"
WHERE (
  "status" = 'PENDING'
  AND "availableAt" <= NOW()
)
OR (
  "status" = 'PROCESSING'
  AND "lockedAt" < NOW() - INTERVAL '60 seconds'
)
ORDER BY "createdAt";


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
SELECT
  gen_random_uuid(),
  'TEST_CONCURRENCY',
  gen_random_uuid(),
  jsonb_build_object(
    'test', true,
    'message', 'Concurrent dispatcher test'
  ),
  'PENDING',
  0,
  NOW(),
  NOW(),
  NOW()
FROM generate_series(1, 2)
RETURNING "id", "eventType", "status", "attempts";

SELECT
  "id",
  "status",
  "attempts",
  "lockedAt",
  "lockToken"
FROM "OutboxEvent"
WHERE "id" IN (
  '295bcf9c-bc48-49e4-bcb5-41fc93b8c715',
  '876c3c21-364f-4ca4-9321-a7d4f8aeba54'
);

SELECT COUNT(*)
FROM "OutboxEvent"
WHERE "id" IN (
  '295bcf9c-bc48-49e4-bcb5-41fc93b8c715',
  '876c3c21-364f-4ca4-9321-a7d4f8aeba54'
);

SELECT
  "status",
  "attempts",
  "output",
  "error",
  "lockedAt",
  "lockToken"
FROM "TaskExecution"
WHERE "id" = '10577f43-d2a7-498b-84ee-68383fccd786';

SELECT
  "status",
  "attempts",
  "publishedAt",
  "lockedAt",
  "lockToken",
  "lastError"
FROM "OutboxEvent"
WHERE "id" = '9bf126c8-319d-4ca5-98a6-93240e635f00';