# Backend API

The Bun and Express API serves the public problem catalog and owns submission creation, lookup, and history. Prisma writes each submission and its outbox event in one PostgreSQL transaction. The [worker service](../worker/README.md) consumes the outbox asynchronously.

[DESIGN_NOTES.md](DESIGN_NOTES.md) records the API contract, token verification, and data visibility rules. [PRODUCT.md](../PRODUCT.md) describes the user workflow.

## Setup

From `backend/`, install the dependencies.

```sh
bun install --frozen-lockfile
```

Create a local environment file. Use a development PostgreSQL database. Configure the Auth0 API to issue RS256 access tokens and use the same audience in the frontend.

`backend/.env`

```dotenv
DATABASE_URL=<DEVELOPMENT_DATABASE_CONNECTION>
DIRECT_URL=<DIRECT_MIGRATION_CONNECTION>
AUTH0_ISSUER_URL=https://<AUTH0_TENANT_DOMAIN>/
AUTH0_AUDIENCE=<AUTH0_API_IDENTIFIER>
PORT=3000
```

Apply the existing Prisma migrations, seed the starter catalog, and start the API.

```sh
bun --bun ./node_modules/prisma/build/index.js migrate deploy
bun run seed:problems
bun run index.ts
```

The seed can be rerun without duplicating problems. It preserves the statement and judge cases of an existing Two Sum entry. The API listens on port 3000 by default.

## API reference

Authenticated routes require an Auth0 user access token in the `Authorization: Bearer <access-token>` header. Missing or invalid credentials return HTTP 401. A submission ID that is missing or belongs to another user returns the same HTTP 404.

| Method | Route | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/problems` | Public | List problems. Supports `q`, `difficulty`, `topic`, `limit`, and `offset`. Returns rows, a matching total, and the next offset. |
| GET | `/api/problems/:id` | Public | Fetch a problem by its stored ID, including statement, limits, and public examples. |
| POST | `/api/submission` | Required | Accept `problemId`, `code`, and `language` (`CPP`, `PYTHON`, or `JAVASCRIPT`, case-insensitive). Return HTTP 202 with `submissionId` and `PENDING` after the database transaction commits. |
| GET | `/api/submission` | Required | List the current user’s submissions newest first, without source code. Supports `status`, `offset`, and `limit` (default 20, capped at 50). |
| GET | `/api/submission/:id` | Required | Return the owner’s submission metadata, `status`, `isFinal`, and source code. Use `?view=status` to omit source code. |

Poll while `isFinal` is false and stop on a final verdict.

## Tests

From `backend/`:

```sh
bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit
bun --no-env-file test submission.test.ts
```

The HTTP tests use local signing keys and in-memory database substitutes. Database-backed tests use `TEST_DATABASE_URL` only when it passes the disposable database guard. The [worker integration launcher](../worker/README.md#integration-tests) provisions that database and runs the end-to-end checks.

## Bruno API collection

1. Open [bruno/remote-code-executor](../bruno/remote-code-executor) in Bruno. Its saved requests target `http://localhost:3000`.
2. Set collection authentication to **Bearer Token**, using a valid Auth0 **user access token** for the configured API audience. Keep it in local Bruno settings. Both saved requests inherit collection authentication.
3. Run **Submit submission** with a seeded `problemId`, source `code`, and a supported `language`. Remove the example `userId` field. The API takes the owner from the token. Expect HTTP 202 and copy the returned `submissionId`.
4. Run **Check Submission Status** after replacing its saved ID with the returned one. Add `?view=status` for verdict-only polling and stop when `isFinal` is true.
