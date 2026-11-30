# backend

To install dependencies:

```bash
bun install
```

To run, provide `DATABASE_URL`, `AUTH0_ISSUER_URL` (the HTTPS issuer ending in `/`), and `AUTH0_AUDIENCE` (the Auth0 API identifier). Configure the API to issue RS256 access tokens.

```bash
bun run index.ts
```

## Submission API

Both routes require an Auth0 user access token in the `Authorization: Bearer <token>` header. Missing or invalid credentials return HTTP 401.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/submission` | Accepts `problemId`, `code`, and `language`. The verified token supplies the owner. Returns HTTP 202 with the submission ID and pending status after the submission and its outbox event commit. |
| `GET /api/submission/:id` | Returns `submissionId`, `problemId`, `status`, `isFinal`, `language`, and `createdAt` for the signed-in owner's submission. An unknown ID or a submission owned by another user returns HTTP 404. |

Poll the status endpoint while `isFinal` is `false` (`PENDING` or `PROCESSING`). Stop polling when `isFinal` is `true` and display the verdict in `status`.

## Tests

Run from `backend/`.

```bash
bun --no-env-file ./node_modules/typescript/bin/tsc --noEmit
bun --no-env-file test submission.test.ts
```

The HTTP tests use an in-memory substitute for Prisma. The transaction test runs when `TEST_DATABASE_URL` points to a migrated disposable PostgreSQL cluster that passes the local test database guard.
