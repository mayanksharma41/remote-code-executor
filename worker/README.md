# Worker service

The backend creates the submission and its outbox event in one PostgreSQL transaction. The worker's outbox dispatcher claims the event and publishes a BullMQ job using the submission ID as the job ID. The submission processor claims the database row, runs the selected language adapter in Docker, and saves the verdict under its execution token.

An execution lease lets a redelivered job reclaim work after the previous owner stops renewing. Terminal orphan recovery checks retained failed jobs and records `SYSTEM_ERROR` for a nonfinal submission whose lease is missing or expired.

## Development setup

Bun, PostgreSQL with the backend migrations applied, Redis, and Docker are required. Install dependencies from the project root.

```bash
(cd backend && bun install)
(cd worker && bun install)
```

Set these environment variables in the worker's runtime environment.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection used by Prisma |
| `REDIS_HOST` | Redis host |
| `REDIS_PORT` | Redis port |

Ensure the local Docker cache contains `python:3.12-slim`, `node:24-bookworm-slim`, and `gcc:12.5.0-bookworm`. The runners use `--pull=never`.

```bash
cd worker
bun run index.ts
```

Submit through the backend or the saved Bruno request. Worker lifecycle logs are JSON. Follow the submission ID across `outbox.published`, `submission.claimed`, `submission.finalized`, and `job.completed`.

## Checks

Run these from the project root.

```bash
(cd backend && bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit)
(cd worker && bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit)
(cd worker && bun --no-env-file test processors/submission-processor.test.ts)
(cd worker && bun --no-env-file test execution/runner-check.test.ts)
bash worker/integration/run-local.sh all
```

The integration launcher requires Docker and a local `redis-server` executable. It creates an isolated PostgreSQL container, applies the migrations, and checks migration status. The `all` suite covers worker contention, outbox recovery, infrastructure failures, persisted verdicts, and an authenticated HTTP submission that reaches Accepted through Redis and Docker. The HTTP test uses local signing keys. Use the frontend smoke test to check a live Auth0 tenant.

See [DESIGN_NOTES.md](DESIGN_NOTES.md) for decisions and limitations and [MASTER_PROJECT_HANDOFF.md](MASTER_PROJECT_HANDOFF.md) for verified evidence and pending work.
