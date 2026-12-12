# Remote Code Execution & Online Judge Platform

Browse coding problems and public examples without an account, then write a solution in C++, Python, or JavaScript. Sign in to submit your code, follow the verdict, and revisit your own submissions. The editor preserves drafts per problem and language across sign-in.

## Quick start

1. [Install the service dependencies](#prerequisites-and-installation) and [configure Auth0](#auth0-setup).
2. [Configure PostgreSQL, apply migrations, and seed the catalog](#backend-setup).
3. [Start Redis and Docker, then run the worker](#worker-setup). [Start the frontend](#frontend-setup) and open the local app.

## Key engineering features

- **Three languages.** C++, Python, and JavaScript run against public and hidden cases. C++ compiles once per submission and reuses the binary in a fresh container for each case.
- **Durable queue handoff.** The API writes the submission and its outbox event in one PostgreSQL transaction. A dispatcher publishes a BullMQ job to Redis using the submission ID as the job ID.
- **Renewable worker ownership.** A conditional update claims the submission. Verdict writes check the current execution token and lease expiry so a stale worker cannot overwrite a result.
- **Auth0 submission privacy.** The API verifies the token signature, issuer, audience, and expiry, and derives the owner from the verified issuer and subject. Submission history, verdicts, and source code are owner-scoped. Public problem routes select only public cases.
- **Bounded execution.** Each case uses the problem’s time and memory limits. The Docker runner also limits CPU, processes, input, and output.

## System architecture

```text
[React frontend] <---- JSON / HTTP ----> [Express API]
       |                                       |
       +---- sign-in ---> [Auth0]              | catalog, submissions, outbox
                                               v
                                     [PostgreSQL]
                                       ^              |
                  test cases, leases,  |              | pending outbox events
                  and final verdicts   |              v
                                       |        [Outbox dispatcher]
                                       |              |
                                       |              v
                                       |        [BullMQ / Redis]
                                       |              |
                                       |              v
                                       +-------- [Judge worker]
                                                      |
                                                      v
                                             [Isolated Docker
                                              compile / run]
```

1. The frontend sends an authenticated `POST /api/submission`. Express returns HTTP 202 with a submission ID and `PENDING` after the PostgreSQL transaction commits.
2. The dispatcher and judge run in the same worker service. The dispatcher publishes the outbox event to Redis. The BullMQ consumer acquires a lease, loads the stored cases, runs Docker, and persists the verdict in PostgreSQL.
3. The frontend polls the owner-only status endpoint while `isFinal` is false. A failed status check can be retried for the same submission.

## Tech stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, TypeScript, Vite, React Router, CodeMirror |
| Backend | Bun, Express, TypeScript, Prisma |
| Worker and sandboxing | Bun, TypeScript, Docker, GCC, Python, Node.js |
| Database | PostgreSQL, including Neon for development |
| Queue | BullMQ, Redis |
| Authentication | Auth0 React SDK, JOSE for API token verification |
| Testing | Bun test runner, Bruno for manual API requests |

## Sandboxing and operational limits

- **Isolation.** Containers run with networking disabled, a read-only root filesystem, dropped capabilities, and privilege escalation disabled. They run as UID and GID 10001 with a 32 MiB temporary filesystem. The per-submission workspace is mounted read-only during execution and writable during C++ compilation. Containers share the Docker host’s kernel.
- **Resource limits.** Containers use up to half a CPU core and 64 processes. Memory and combined memory-plus-swap use the same configured cap. The per-case execution timer begins after startup, which has its own timeout. C++ compilation has separate time and memory limits. The adapters cap source at 256 KiB, and the runner defaults to 1 MiB of stdin and 64 KiB of combined stdout and stderr.
- **Cleanup.** The runner attempts forced container removal within a bounded cleanup window, and the adapters remove their temporary workspaces in `finally` blocks. Abrupt shutdown or a Docker outage can leave containers for an operator to investigate.
- **Recovery.** A replacement can acquire an expired lease, and a running container or part of a C++ batch can overlap the replacement. Token checks protect verdict writes. Outbox publish timeouts bound the wait, and a timed-out Redis command can still succeed. Terminal orphan recovery needs a retained failed Redis job and an expired or missing lease. Published jobs lost from Redis have no automatic replay. Retained failed jobs accumulate until a cleanup policy is established.
- **Verification limits.** The handoff records live SIGTERM during execution, timed lease renewal, and real BullMQ stall recovery as unverified. The result contract provides status and finality. Per-case results, compiler diagnostics, and execution telemetry would require changes to storage and the API.

See the [backend design notes](backend/DESIGN_NOTES.md), [worker design notes](worker/DESIGN_NOTES.md), and [worker handoff](worker/MASTER_PROJECT_HANDOFF.md#operational-limits) for details and historical verification.

## Repository structure

```text
.
├── backend/                     Express API, Prisma schema, migrations, seed, tests
│   └── DESIGN_NOTES.md          API contract and ownership rules
├── frontend/                    React catalog, editor, verdicts, submission history
├── worker/                      Outbox dispatcher, BullMQ consumer, Docker runners
│   ├── DESIGN_NOTES.md          Worker decisions and verification
│   └── MASTER_PROJECT_HANDOFF.md Operational limits and regression evidence
├── bruno/remote-code-executor/   Saved API requests
├── DESIGN.md                    Interface and accessibility conventions
└── PRODUCT.md                   User workflow, capabilities, and constraints
```

See [PRODUCT.md](PRODUCT.md) for access and workflow decisions and [DESIGN.md](DESIGN.md) for theme, layout, and accessibility conventions.

## End-to-end local setup

### Prerequisites and installation

Install Bun, Docker with a running engine, and the Redis server executable. Create a development PostgreSQL database, either local or hosted, and have an Auth0 tenant available for browser sign-in. Bruno is optional. From the repository root, install each service’s locked dependencies.

```sh
(cd backend && bun install --frozen-lockfile)
(cd frontend && bun install --frozen-lockfile)
(cd worker && bun install --frozen-lockfile)
```

### Auth0 setup

1. Create an Auth0 **API** with **RS256** signing. Use its Identifier for both `AUTH0_AUDIENCE` and `VITE_AUTH0_AUDIENCE`.
2. Create a **Single Page Application**. Put `http://localhost:5173` in Allowed Callback URLs, Allowed Logout URLs, and Allowed Web Origins. Use that exact origin when opening the app.
3. If the API uses per-app authorization, grant the SPA **User-delegated Access** in the API’s **Application Access** settings. Use a tenant test account from a connection enabled for the SPA.

### Backend setup

Create `backend/.env`. Replace the placeholders with local development settings. `DATABASE_URL` is the runtime and seed connection. Prisma uses `DIRECT_URL` for migrations. Both must target the same development database.

```dotenv
DATABASE_URL=<DEVELOPMENT_DATABASE_CONNECTION>
DIRECT_URL=<DIRECT_MIGRATION_CONNECTION>
AUTH0_ISSUER_URL=https://<AUTH0_TENANT_DOMAIN>/
AUTH0_AUDIENCE=<AUTH0_API_IDENTIFIER>
DEMO_SUBMISSION_ALLOWED_SUBJECTS=<AUTH0_USER_SUBJECT_1>,<AUTH0_USER_SUBJECT_2>
PORT=3000
```

Set `DEMO_SUBMISSION_ALLOWED_SUBJECTS` to a comma-separated list of the invited users’ Auth0 user IDs (the exact token `sub` values). Full canonical owner keys from the same issuer are also accepted. An unset or empty list disables new submissions. Restart the backend after changing the list. Signed-in users can recheck access without signing out, and existing submission history stays available to its owner.

From the repository root, run the following in a dedicated **API terminal**. The seed can be rerun without duplicating catalog entries and preserves the statement and cases for an existing Two Sum problem.

```sh
cd backend
bun --bun ./node_modules/prisma/build/index.js migrate deploy
bun run seed:problems
bun run index.ts
```

### Worker setup

Create `worker/.env` using the same migrated development database as the API.

```dotenv
DATABASE_URL=<DEVELOPMENT_DATABASE_CONNECTION>
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
```

In a separate **Redis terminal**, from any directory, start Redis if a local instance is not already listening on port 6379.

```sh
redis-server --bind 127.0.0.1 --port 6379
```

Start Docker and run these commands from any directory. The runner uses `--pull=never`, so the images need to be present before judging.

```sh
docker info
docker pull gcc:12.5.0-bookworm
docker pull python:3.12-slim
docker pull node:24-bookworm-slim
```

From the repository root, in a separate **worker terminal**, run:

```sh
cd worker
bun run index.ts
```

To trace a verdict, follow the submission ID through `outbox.published`, `submission.claimed`, `submission.finalized`, and `job.completed` in the worker logs. If Docker was unavailable and a submission finalized with **System error**, restore Docker and submit again.

### Frontend setup

Create `frontend/.env`. Use the Auth0 domain without a scheme, the SPA’s client ID, and the configured API Identifier. Vite exposes `VITE_` values to the browser, so keep private settings out of this file.

```dotenv
VITE_AUTH0_DOMAIN=<AUTH0_TENANT_DOMAIN>
VITE_AUTH0_CLIENT_ID=<AUTH0_SPA_CLIENT_ID>
VITE_AUTH0_AUDIENCE=<AUTH0_API_IDENTIFIER>
VITE_API_BASE_URL=
```

Leave `VITE_API_BASE_URL` blank to use the Vite proxy from `/api` to `http://127.0.0.1:3000`. When using a separate API origin, set the origin without the `/api` suffix.

From the repository root, in a separate **frontend terminal**, run:

```sh
cd frontend
bun run dev
```

Open [http://localhost:5173](http://localhost:5173). The catalog is available anonymously. A running worker is needed to turn a submitted solution into a verdict.

## API reference

Send `Authorization: Bearer <AUTH0_USER_ACCESS_TOKEN>` on authenticated routes. Missing or invalid credentials return HTTP 401. The submission detail route returns the same HTTP 404 for non-owners and missing submissions.

| Method | Route | Authentication | Behavior |
| --- | --- | --- | --- |
| GET | `/api/problems` | Public | Search titles with `q`, filter by `difficulty` and `topic`, and paginate with `limit` (default 20, max 100) and `offset`. Returns `problems`, `total`, and `nextOffset`. |
| GET | `/api/problems/:id` | Public | Get the statement, resource limits, and public examples by stored problem ID. |
| GET | `/api/me` | Auth0 user | Return `{ canSubmit }` for the current user. |
| POST | `/api/submission` | Invited Auth0 user | Accept `problemId`, `code`, and `language` (`CPP`, `PYTHON`, or `JAVASCRIPT`, case-insensitive). Respond with HTTP 202 and `{ message, submissionId, status }` after commit. A valid user without access receives HTTP 403 with code `SUBMISSION_ACCESS_REQUIRED`. |
| GET | `/api/submission` | Auth0 user | List the owner’s submissions, newest first with ID as the tiebreaker. Supports `status`, `offset`, and `limit` (default 20, capped at 50). Returns `submissions`, `total`, and `nextOffset`. Each row has `id`, `status`, `isFinal`, `language`, `createdAt`, `problemId`, and `problemTitle`. |
| GET | `/api/submission/:id` | Auth0 user | Get `submissionId`, `problemId`, `status`, `isFinal`, `language`, `createdAt`, and `code` for the owner. Use `?view=status` to omit code when polling. |

`PENDING` and `PROCESSING` are active states. Stop polling when the response sets `isFinal` to `true`. See the [backend API contract](backend/DESIGN_NOTES.md#api) for the full status and error behavior.

## Tests and Bruno

### Backend and worker checks

Run from the repository root after installing dependencies.

```sh
(cd backend && bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit)
(cd backend && bun --no-env-file test submission.test.ts)
(cd worker && bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit)
(cd worker && bun --no-env-file test processors/submission-processor.test.ts)
(cd worker && bun --no-env-file test execution/runner-check.test.ts)
```

- The backend’s in-memory HTTP tests use local signing keys and a temporary loopback port. Database-backed tests require a disposable local PostgreSQL database passed as `TEST_DATABASE_URL`. The guard requires an explicit loopback port other than `5432` and a database named `rce_test_` followed by 12 lowercase hexadecimal characters. The launcher below provisions this database and enables the full authenticated end-to-end test, which also needs Redis and Docker.
- The worker processor unit tests use fake dependencies. The runner isolation tests require Docker and the three pre-pulled language images. They do not require PostgreSQL or Redis.

### Integration tests

Run from the repository root.

```sh
bash worker/integration/run-local.sh all
```

The launcher requires Docker, the pulled runner images, and the local `redis-server` executable. It starts a disposable PostgreSQL 16 container on a loopback port, applies and checks migrations, and supplies `TEST_DATABASE_URL` to the tests. Fixtures start local Redis on temporary ports as needed. The suite covers worker contention, outbox recovery, infrastructure failures, persisted Docker verdicts, and an authenticated HTTP submission that reaches `ACCEPTED`. For just the infrastructure failure checks, pass `failure-paths` in place of `all`.

### Frontend build and smoke test

Run from `frontend/`. The build type-checks the code and writes `dist/`. Preview serves the build at the URL Vite prints. If you test live sign-in on the preview origin, register that origin in Auth0 too.

```sh
bun run build
bun run preview
```

With the full stack running, browse anonymously, change languages and check that each draft is preserved, then sign in from the workspace and verify that it restores the draft. Submit a correct and an incorrect solution and verify polling stops at the final verdict. Use a second account to confirm it cannot see the first account’s history or fetch its source code. At a narrow viewport, verify both workspace panes. When hosting the built SPA, serve `index.html` for client-side routes and forward `/api` to the backend, or configure a separate API origin.

### Bruno collection

1. Open [bruno/remote-code-executor](bruno/remote-code-executor) in Bruno. The saved requests target `http://localhost:3000` and inherit collection authentication.
2. Set the collection auth type to **Bearer Token** in your local Bruno workspace. Use a valid user access token issued for the configured Auth0 API audience in place of `<AUTH0_USER_ACCESS_TOKEN>`. Keep the credential in local secret storage.
3. Run **Submit submission** with a seeded `problemId`, a supported `language`, and `code`. Remove the legacy `userId` field from the sample body. On HTTP 202, copy the returned `submissionId`.
4. In **Check Submission Status**, replace the saved ID with the returned one, clear the sample GET body, and append `?view=status` for verdict-only polling. Stop when `isFinal` is true.
