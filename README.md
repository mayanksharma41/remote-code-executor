# Remote Code Executor

An online judge for C++, Python, and JavaScript. A Bun and Express API accepts submissions, a BullMQ worker evaluates them against stored test cases in Docker, and a React frontend polls for verdicts.

**[Open the live judge](https://remote-code-executor-seven.vercel.app/)**

Anyone can browse problems and write solutions. Submitting and executing code require an invitation. Use **Request access** on the site to ask for one. Inviting users lets the operator control access to the shared runner and its compute resources.

[Architecture](#system-architecture) · [Run locally](#end-to-end-local-setup) · [API reference](#api-reference) · [Tests](#testing-and-verification)

## Key features

- Search and filter the problem catalog, view public examples, and edit solutions in CodeMirror. Drafts stay in the browser by problem and language and survive the sign-in redirect.
- Submit C++, Python, or JavaScript and follow the verdict without keeping the original HTTP request open.
- Revisit your own submissions and saved source code after signing in with Auth0.

## System architecture

```mermaid
flowchart LR
    Browser["Browser"]
    UI["React frontend · Vercel"]
    Auth["Auth0"]
    DB[("Neon PostgreSQL")]

    subgraph VM["GCP Compute Engine VM"]
        Proxy["Caddy"]
        API["Bun / Express API"]
        Outbox["Outbox dispatcher"]
        Queue[("BullMQ / Redis")]
        Judge["Judge consumer"]
        Runner["Docker runners"]

        Proxy --> API
        Outbox -->|Publish| Queue
        Queue -->|Deliver| Judge
        Judge -->|Compile and run| Runner
    end

    Browser -->|Load app| UI
    Browser -->|Sign in| Auth
    Browser -->|HTTPS API requests| Proxy
    API -->|Problems, submissions, outbox| DB
    DB -->|Pending outbox events| Outbox
    Judge -->|Read cases, manage leases, persist verdict| DB
```

Vercel serves the frontend and rewrites client-side routes to the app entry point so direct links and page refreshes work. Browser API calls use the configured API origin. Caddy terminates HTTPS on the GCP VM, where systemd manages the API and worker as separate services. The outbox dispatcher and judge consumer run in the same worker process. Redis and Docker run on that VM, while Neon hosts PostgreSQL. See the [Vercel routing configuration](frontend/vercel.json).

### Submission workflow

1. The API verifies the Auth0 token and checks submission access. In one PostgreSQL transaction it inserts the `PENDING` submission and its outbox event, then responds with HTTP 202 and the submission ID.
2. The outbox dispatcher claims the event and publishes a BullMQ job using the submission ID as the job ID. The judge consumer takes an execution lease, loads the stored test cases, and invokes the appropriate Docker runner.
3. The worker writes the verdict only while it holds the current execution token and an unexpired lease. The browser polls the owner-only endpoint until `isFinal` is true. It can retry a failed status check for the same submission.

### Engineering decisions

| Decision | What it solves |
| --- | --- |
| Transactional outbox | Committing the submission and its dispatch record together prevents partial writes. The HTTP request can succeed while Redis is temporarily unavailable, and the dispatcher retries publication with capped exponential backoff. |
| Renewable PostgreSQL leases | A conditional write grants ownership to one worker at a time. Expired leases can be reclaimed, and token checks prevent an earlier worker from overwriting a newer verdict. |
| Separate job retries and terminal recovery | BullMQ allows up to three attempts with exponential backoff. Recovery can mark an unfinished submission `SYSTEM_ERROR` when its Redis job is still failed and its execution lease is absent or expired. |
| Compile C++ once | The C++ runner compiles in a separate container, then reuses the executable in a fresh container for each test case. |
| Verified submission ownership | The API derives ownership from the verified token issuer and subject. Owners can read their own history and source independently of their current permission to submit. |

See the [backend design notes](backend/DESIGN_NOTES.md) and [worker design notes](worker/DESIGN_NOTES.md) for implementation details.

## Security and sandboxing

- **API access.** The API verifies Auth0 access-token signatures, issuer, audience, and expiration. Only allowlisted users can create submissions. History and source queries are scoped to the authenticated owner. Public problem routes return public examples and keep hidden cases on the server.
- **Container isolation.** Every run uses a non-root container (UID and GID 10001) with networking disabled, a read-only root filesystem, dropped capabilities, and privilege escalation disabled. The temporary filesystem is limited to 32 MiB. The per-submission workspace is mounted read-only during execution and writable for C++ compilation.
- **Resource controls.** Each container is limited to half a CPU core and 64 processes. Execution uses the problem’s time and memory limits, with swap constrained by the memory-plus-swap cap. Startup has a separate timeout, and compilation has its own time and memory limits. The language adapters cap source at 256 KiB. Runner defaults cap stdin at 1 MiB and combined stdout and stderr at 64 KiB.

## Technology stack

| Layer | Tools |
| --- | --- |
| Frontend | React, TypeScript, Vite, React Router, CodeMirror |
| API and worker | Bun, Express, TypeScript, Prisma |
| Data and queue | PostgreSQL on Neon, Redis, BullMQ |
| Authentication | Auth0 React SDK, JOSE |
| Execution | Docker, GCC for C++17, Python 3.12, Node.js 24 |
| Deployment | Vercel, GCP Compute Engine, Caddy, systemd |
| Testing | Bun test runner, Bruno |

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

## Testing and verification

The deployed application was verified for anonymous browsing and editing, Auth0 sign-in, direct navigation and page refresh, and Accepted verdicts in C++, Python, and JavaScript. The live checks also covered invite-only submissions, the Request access link, and owner-only submission history. All eight Docker runner tests passed on the GCP Linux VM under the worker’s restrictive file creation mask (`0077`).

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
- The worker processor unit tests use fake dependencies. The Docker runner tests cover language execution and limit handling. They require Docker and the three pre-pulled language images. They do not require PostgreSQL or Redis.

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

With the full stack running, browse anonymously, change languages and check that each draft is preserved, then sign in from the workspace and verify that it restores the draft. With an invited account, submit a correct and an incorrect solution and verify that polling stops at the final verdict. Use a second, uninvited account to check that submissions are disabled and that it cannot access the other account’s history or source code. At a narrow viewport, verify both workspace panes. When hosting the built SPA, serve `index.html` for client-side routes and forward `/api` to the backend, or configure a separate API origin.

### Bruno collection

1. Open [bruno/remote-code-executor](bruno/remote-code-executor) in Bruno. The saved requests target `http://localhost:3000` and inherit collection authentication.
2. Set the collection auth type to **Bearer Token** in your local Bruno workspace. Use a valid user access token issued for the configured Auth0 API audience in place of `<AUTH0_USER_ACCESS_TOKEN>`. Keep the credential in local secret storage.
3. Run **Submit submission** with a seeded `problemId`, a supported `language`, and `code`. Remove the legacy `userId` field from the sample body. On HTTP 202, copy the returned `submissionId`.
4. In **Check Submission Status**, replace the saved ID with the returned one, clear the sample GET body, and append `?view=status` for verdict-only polling. Stop when `isFinal` is true.

## Operational limits

- Docker containers share the VM kernel. The runner attempts forced container removal within a bounded cleanup window and removes temporary workspaces in `finally` blocks. Abrupt shutdown or a Docker outage can leave containers for an operator to investigate.
- A running container or the rest of a C++ batch can overlap a replacement after lease expiry. The execution token protects the verdict write.
- A Redis publish may still succeed after the dispatcher times out. Stable job IDs and execution claims limit the effects of repeat delivery. Already published jobs lost from Redis have no automatic replay. Failed jobs remain in Redis as recovery evidence and accumulate until a cleanup policy is established.
- The handoff records live SIGTERM during execution, timed lease renewal, and recovery from a real BullMQ stall as unverified. The result contract exposes status and finality. Per-case results, compiler diagnostics, and execution telemetry would require changes to storage and the API.

See the [worker handoff](worker/MASTER_PROJECT_HANDOFF.md#operational-limits) for recovery details and historical verification.
