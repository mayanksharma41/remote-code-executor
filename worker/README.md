# Worker service

The backend creates the submission and its outbox event in one PostgreSQL transaction. The worker's outbox dispatcher claims the event and publishes a BullMQ job using the submission ID as the job ID. The submission processor claims the database row, runs the selected language adapter in Docker, and saves the verdict under its execution token.

An execution lease lets a redelivered job reclaim work after the previous owner stops renewing. Terminal orphan recovery checks retained failed jobs and records `SYSTEM_ERROR` for a nonfinal submission whose lease is missing or expired.

## Development setup

Bun, PostgreSQL with the backend migrations applied, Redis, and Docker are required. Install dependencies from the project root.

```bash
(cd backend && bun install --frozen-lockfile)
(cd worker && bun install --frozen-lockfile)
```

Set these environment variables in the worker's runtime environment.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection used by Prisma |
| `REDIS_HOST` | Redis host |
| `REDIS_PORT` | Redis port |

Use the same migrated database as the [backend](../backend/README.md#setup). For local development, create `worker/.env` with these settings.

```dotenv
DATABASE_URL=<DEVELOPMENT_DATABASE_CONNECTION>
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
```

Start Redis in a separate terminal if it is not already running. Ensure the Docker engine is running and pull the runner images ahead of time. The runners use `--pull=never`.

```sh
redis-server --bind 127.0.0.1 --port 6379
```

```sh
docker info
docker pull gcc:12.5.0-bookworm
docker pull python:3.12-slim
docker pull node:24-bookworm-slim
```

```bash
cd worker
bun run index.ts
```

Submit through the backend or the saved Bruno request. Worker lifecycle logs are JSON. Follow the submission ID across `outbox.published`, `submission.claimed`, `submission.finalized`, and `job.completed`.

## Security & container sandboxing design

- **Container isolation.** Runners disable networking, use a read-only root filesystem, drop Linux capabilities, and disallow privilege escalation. Code runs as a non-root user with a bounded temporary filesystem. Each run receives a dedicated workspace mount, read-only during execution. C++ compilation uses a writable workspace to produce the binary.
- **Resource controls.** The runner caps CPU at half a core and limits the container to 64 processes. It caps memory and memory-plus-swap at the configured memory limit. The execution timer starts after container startup, which has its own timeout. The default limits are 1 MiB for stdin and 64 KiB for combined stdout and stderr. Source is capped at 256 KiB by each language adapter.
- **Cleanup and recovery.** The runner attempts forced container removal in a bounded cleanup step. The language adapters remove their temporary directories in `finally` blocks. Lease recovery protects final writes, but a container already running can overlap a replacement after lease loss. Published jobs lost from Redis have no automatic replay.

Docker containers share the runner host’s kernel. The worker’s [operational handoff](MASTER_PROJECT_HANDOFF.md#operational-limits) records the remaining isolation and recovery limits. The [backend design notes](../backend/DESIGN_NOTES.md) describe token validation and data visibility.

## Checks

Run these from the project root.

```bash
(cd backend && bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit)
(cd worker && bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit)
(cd worker && bun --no-env-file test processors/submission-processor.test.ts)
(cd worker && bun --no-env-file test execution/runner-check.test.ts)
```

## Integration tests

Run from the repository root.

```sh
bash worker/integration/run-local.sh all
```

The integration launcher requires Docker and a local `redis-server` executable. It creates an isolated PostgreSQL container, applies the migrations, and checks migration status. The `all` suite covers worker contention, outbox recovery, infrastructure failures, persisted verdicts, and an authenticated HTTP submission that reaches Accepted through Redis and Docker. The HTTP test uses local signing keys. Use the frontend smoke test to check a live Auth0 tenant.

See [DESIGN_NOTES.md](DESIGN_NOTES.md) for decisions and limitations and [MASTER_PROJECT_HANDOFF.md](MASTER_PROJECT_HANDOFF.md) for verified evidence and pending work.
