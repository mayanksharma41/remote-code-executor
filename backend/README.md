# backend

To install dependencies:

```bash
bun install
```

To run, provide `DATABASE_URL`, `AUTH0_ISSUER_URL` (the HTTPS issuer ending in `/`), and `AUTH0_AUDIENCE` (the Auth0 API identifier). Configure the API to issue RS256 access tokens.

```bash
bun run index.ts
```

## Problem catalog

From `backend/`, use the development database's `DIRECT_URL` for migrations and `DATABASE_URL` for the seed. Apply the migrations before starting the updated backend:

```bash
bun --bun ./node_modules/prisma/build/index.js migrate deploy
bun run seed:problems
```

The seed loads the six starter problems, their difficulty and topic labels, and judge cases. It preserves the statement and cases for an existing Two Sum entry. You can rerun it without creating duplicates.

## Submission API

These routes require an Auth0 user access token in the `Authorization: Bearer <token>` header. Missing or invalid credentials return HTTP 401.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/submission` | Accepts `problemId`, `code`, and `language`. The verified token supplies the owner. Returns HTTP 202 with the submission ID and pending status after the submission and its outbox event commit. |
| `GET /api/submission` | Lists the signed-in owner's submissions newest first. Supports `limit` (default 20, maximum 50), `offset`, and an optional `status` filter. Returns `{ submissions, total, nextOffset }`. The list omits source code. |
| `GET /api/submission/:id` | Returns `submissionId`, `problemId`, `status`, `isFinal`, `language`, `createdAt`, and `code` to the owner. Use `?view=status` to poll without source code. Missing IDs and submissions owned by another user return the same HTTP 404. |

Poll the status endpoint while `isFinal` is `false` (`PENDING` or `PROCESSING`). Stop polling when `isFinal` is `true` and display the verdict in `status`.

## Tests

Run from `backend/`.

```bash
bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit
bun --no-env-file test submission.test.ts
```

The HTTP tests use an in-memory substitute for Prisma. The transaction test runs when `TEST_DATABASE_URL` points to a migrated disposable PostgreSQL cluster that passes the local test database guard.
