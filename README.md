# Grok bot CLone

building grok bot clone that let users create agents that
can work across conversations, use tools, and eventually run background
tasks in a shared user workspace.

> **Project directory:** `E:\Grok bot CLone`\
> **Status:** Early development --- Foundation complete; Authentication
> and User Workspace (Phase 2) in progress.

## Table of contents

-   [Project vision](#project-vision)
-   [Current technology stack](#current-technology-stack)
-   [Repository structure](#repository-structure)
-   [Architecture overview](#architecture-overview)
-   [Current implementation status](#current-implementation-status)
-   [Getting started](#getting-started)
-   [Environment configuration](#environment-configuration)
-   [Database and Prisma](#database-and-prisma)
-   [Authentication API](#authentication-api)
-   [Development commands](#development-commands)
-   [Security notes](#security-notes)
-   [Roadmap](#roadmap)
-   [Development workflow](#development-workflow)

## Project vision

Grok bot CLone is being built as a persistent AI agent platform. The
long-term product direction includes:

-   Long-lived agents that retain their identity and configuration
    across conversations.
-   One shared persistent workspace/computer per user, accessible to
    that user's agents.
-   Cross-conversation memory.
-   Background tasks, scheduled routines, event-triggered automations,
    and standing duties.
-   Tool and service integrations such as Gmail, Calendar, GitHub, and
    Notion.
-   Browser, terminal, and file access in an isolated cloud environment.
-   Execution history, notifications, permissions, and approval flows
    for sensitive actions.

These are product goals; not all capabilities are implemented yet.

## Current technology stack

  Area                     Technology
  ------------------------ ----------------------------------------------
  Monorepo                 pnpm workspaces, Turborepo
  Frontend                 Next.js 16, React, TypeScript
  Backend API              NestJS 12, TypeScript
  ORM                      Prisma 7
  Database                 PostgreSQL (local Docker development)
  Database driver          `pg` with `@prisma/adapter-pg`
  Queue                    BullMQ
  Queue backend            Redis
  Worker                   Standalone TypeScript worker
  Authentication           bcrypt, JWT, Passport strategy (in progress)
  Browser cookie parsing   cookie-parser
  Validation               class-validator, class-transformer

## Repository structure

``` text
Grok bot CLone/
├── apps/
│   ├── api/                 # NestJS API
│   │   ├── prisma/          # Prisma schema and migrations
│   │   └── src/
│   │       ├── auth/        # Signup, login, cookie auth (in progress)
│   │       ├── prisma/      # Prisma module and service
│   │       └── tasks/       # Background task API
│   ├── web/                 # Next.js frontend
│   └── worker/              # BullMQ background worker
├── packages/
│   └── config/              # Shared configuration package (placeholder)
├── docker-compose.yml       # Local PostgreSQL and Redis
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
└── turbo.json
```

## Architecture overview

### Application services

-   **Web app:** Next.js frontend.
-   **API:** NestJS handles HTTP requests, authentication,
    authorization, business logic, and task creation.
-   **Database:** PostgreSQL is the source of truth for application
    data.
-   **Queue:** Redis and BullMQ carry background jobs.
-   **Worker:** Processes queued jobs and persists execution state
    through Prisma.

### Background task flow

``` text
API request
    |
    v
PostgreSQL transaction
  - TaskExecution
  - OutboxEvent
    |
    v
Outbox dispatcher
    |
    v
Redis / BullMQ
    |
    v
Worker
    |
    v
PostgreSQL execution status
```

The transactional outbox is used so task creation and the event that
should publish the task are recorded together in the database.

## Current implementation status

### Foundation

-   [x] pnpm monorepo and Turborepo setup.
-   [x] Next.js web application scaffold.
-   [x] NestJS API scaffold.
-   [x] Standalone BullMQ worker.
-   [x] Docker Compose development infrastructure for PostgreSQL and
    Redis.
-   [x] Prisma 7 setup and PostgreSQL adapter.
-   [x] Task execution and transactional outbox schema.
-   [x] Worker processing, retries, execution tracking, and cancellation
    work.

### Authentication and user workspace --- in progress

-   [x] User and Workspace Prisma models.
-   [x] One-to-one User-to-Workspace relationship.
-   [x] Nullable `passwordHash` field added to User.
-   [x] Signup DTO and request validation.
-   [x] Password hashing with bcrypt.
-   [x] Signup creates a user and workspace in a Prisma nested write.
-   [x] Duplicate email returns `409 Conflict`.
-   [x] Login verifies password with bcrypt.
-   [x] JWT access token generation.
-   [x] Login sends the JWT in an HttpOnly `access_token` cookie (not in
    the JSON response).
-   [x] Logout clears the `access_token` cookie.
-   [x] Cookie parser, credentialed CORS, and global validation
    configured.
-   [x] JWT strategy file created and type-checked.
-   [ ] Confirm JWT strategy registration in AuthModule.
-   [ ] Implement and test JWT authentication guard.
-   [ ] Add an authenticated-user decorator.
-   [ ] Protect private API routes.
-   [ ] Enforce workspace-level authorization and tenant isolation.
-   [ ] Add CSRF protection appropriate to the cookie-based browser
    flow.
-   [ ] Connect Next.js signup/login flows.

**Current authentication behavior:** Access tokens are configured to
expire after 15 minutes. Logout clears the browser cookie but does not
revoke a copied JWT. A copied token remains usable until it expires.
Refresh-token sessions and server-side session revocation are deferred.

## Getting started

### Prerequisites

Install the following tools:

-   Node.js (use a supported LTS release where possible).
-   pnpm.
-   Docker Desktop with Docker Compose.
-   Git.

### 1. Install dependencies

From the repository root:

``` powershell
pnpm install
```

If pnpm reports blocked dependency build scripts, review and approve
only the required packages:

``` powershell
pnpm approve-builds
```

### 2. Start PostgreSQL and Redis

From the repository root:

``` powershell
docker compose up -d
```

Check container status:

``` powershell
docker compose ps
```

The API and worker currently use the local Docker PostgreSQL database
for development. Redis is also provided by Docker.

### 3. Configure API environment variables

Create or update `apps/api/.env`. Use your own local values; do not
commit this file.

``` env
DATABASE_URL="postgresql://<user>:<password>@localhost:5432/agent_platform?schema=public"

PORT=3001

REDIS_HOST=127.0.0.1
REDIS_PORT=6379

JWT_SECRET="<generate-a-long-random-secret>"
JWT_EXPIRES_IN=15m

WEB_URL=http://localhost:3000

# Optional observability credentials:
OBSERVE_APP_KEY=
OBSERVE_APP_SECRET=
```

Generate a random JWT secret with Node.js:

``` powershell
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

Keep secrets private. Never commit `.env` files or paste production
secrets into issue trackers or chat.

### 4. Apply database migrations

From the repository root:

``` powershell
pnpm --filter api exec prisma migrate dev
```

Regenerate Prisma Client when needed:

``` powershell
pnpm --filter api exec prisma generate
```

The Prisma CLI configuration is in `apps/api/prisma.config.ts`. In the
current local Docker setup, it should read `DATABASE_URL`.

### 5. Start the development apps

From the repository root:

``` powershell
pnpm dev
```

This runs the configured Turborepo development tasks. The API listens on
port `3001` by default. The web app normally uses port `3000`.

If you want to start an individual app, use its workspace filter, for
example:

``` powershell
pnpm --filter api dev
```

## Database and Prisma

The Prisma schema is located at:

``` text
apps/api/prisma/schema.prisma
```

The current schema includes these application models:

-   `User`
-   `Workspace`
-   `Agent`
-   `Conversation`
-   `Message`
-   `TaskExecution`
-   `OutboxEvent`

It also defines enums for agent status, message role, task execution
status, and outbox event status.

The `User` model has a nullable `passwordHash` field to preserve
compatibility with the pre-existing user row. New signups should always
store a bcrypt hash, never a plaintext password.

A user has at most one workspace through the unique `Workspace.ownerId`
relation. Signup creates the user and workspace together.

### Create a migration

After editing `schema.prisma`:

``` powershell
pnpm --filter api exec prisma migrate dev --name <descriptive_migration_name>
```

Do not use `prisma migrate reset` on a database containing data you need
to preserve.

## Authentication API

The API base URL in local development is:

``` text
http://localhost:3001
```

### Sign up

`POST /auth/signup`

Example JSON body:

``` json
{
  "name": "Example User",
  "email": "user@example.com",
  "password": "Use-A-Strong-Password"
}
```

The service hashes the password with bcrypt and creates the user's
workspace as part of the user creation operation. Duplicate email
addresses return `409 Conflict`.

### Log in

`POST /auth/login`

Example JSON body:

``` json
{
  "email": "user@example.com",
  "password": "Use-The-Registered-Password"
}
```

On successful login, the API sets an `access_token` cookie with:

-   `HttpOnly`
-   `SameSite=Lax`
-   `Path=/`
-   `Secure` enabled when `NODE_ENV=production`
-   A 15-minute maximum age

The JWT is not included in the JSON response body. The response contains
a success message and safe user information.

### Log out

`POST /auth/logout`

The endpoint clears the `access_token` cookie using matching cookie
options.

**Important:** Current logout is client-cookie clearing, not server-side
token revocation. A copied JWT remains valid until its expiry. Do not
describe this as immediate token invalidation.

### Browser integration notes

The API enables credentialed CORS for `WEB_URL` (default
`http://localhost:3000`). Browser requests from the frontend must
include credentials, for example with
`fetch(..., { credentials: "include" })`.

Before deploying a browser-based cookie-auth flow, complete and verify
CSRF protections, production HTTPS, cookie domain/origin policy, and
authorization checks.

## Development commands

Run these from the repository root unless otherwise noted.

  -----------------------------------------------------------------------------------------------
  Purpose                             Command
  ----------------------------------- -----------------------------------------------------------
  Install workspace dependencies      `pnpm install`

  Start development apps              `pnpm dev`

  Build workspace                     `pnpm build`

  Run lint tasks                      `pnpm lint`

  Check TypeScript                    `pnpm check-types`

  Start API only                      `pnpm --filter api dev`

  Check migration status              `pnpm --filter api exec prisma migrate status`

  Create a migration                  `pnpm --filter api exec prisma migrate dev --name <name>`

  Generate Prisma Client              `pnpm --filter api exec prisma generate`

  Start Docker services               `docker compose up -d`

  Stop Docker services                `docker compose down`
  -----------------------------------------------------------------------------------------------

Stopping Compose services does not require deleting named volumes. Do
not remove database volumes unless you intentionally want to delete
local database data.

## Security notes

-   Store password hashes, never plaintext passwords.
-   Never return `passwordHash` from API responses.
-   Keep `JWT_SECRET` outside source control.
-   Use HTTPS and secure cookies in production.
-   Keep cookie options consistent when setting and clearing cookies.
-   Use an explicit CORS origin when credentials are enabled; do not
    combine credentialed requests with wildcard origins.
-   Add CSRF protection before relying on cookies for browser
    authentication.
-   Authentication alone is not authorization: every user-owned resource
    must be scoped to the authenticated user's workspace.
-   Validate ownership on the server; never trust a workspace or user ID
    supplied by the client without checking it.
-   Treat the current 15-minute JWT as a bearer credential. Clearing a
    cookie does not revoke a token that has already been copied.
-   Isolate worker/sandbox execution and apply least-privilege
    permissions as those capabilities are developed.

## Roadmap

The project's development roadmap is:

1.  **Foundation** --- repository, project structure, Docker,
    PostgreSQL, Redis, Prisma, environment configuration.
2.  **Authentication and user workspace** --- signup/login, user
    identity, one workspace per user, authorization, workspace
    isolation.
3.  **Agent system** --- create and configure agents, instructions,
    tools, and permissions.
4.  **AI orchestrator** --- model integration, tool calling, execution
    loop, conversation management.
5.  **Persistent memory** --- conversation history, user memory, agent
    memory, semantic retrieval.
6.  **Background execution** --- queues, workers, task status, retries,
    execution history.
7.  **Cloud computer** --- persistent sandbox, filesystem, terminal,
    browser.
8.  **Integrations and automation** --- connected services, schedules,
    webhooks, standing duties.
9.  **Production readiness** --- permissions, approvals, audit logs,
    notifications, monitoring, deployment.

Background execution infrastructure has been developed ahead of the
original sequence. Authentication and workspace isolation remain the
current focus.

## Development workflow

When implementing or changing code:

1.  Inspect the existing implementation before editing.
2.  Make a focused change and explain its purpose.
3.  Run the relevant type checks and tests.
4.  Update this README in the same change whenever setup, architecture,
    environment variables, commands, API behavior, security behavior, or
    implementation status changes.
5.  Keep the status and roadmap honest: distinguish implemented,
    in-progress, and planned functionality.
6.  Never add real credentials, access tokens, or other secrets to this
    document.

The README is maintained alongside the codebase. It should be reviewed
whenever code or project setup changes.
