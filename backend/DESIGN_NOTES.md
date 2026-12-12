# Backend design and API contract

## Architecture and decisions

- **Application boundary.** `index.ts` configures Prisma, starts Express, and handles shutdown. `createApp` accepts the database and token verifier so HTTP tests can exercise the routes with controlled dependencies.
- **Submission and outbox.** Validate required fields and supported languages first, then look up the problem and insert the `PENDING` submission and `SUBMISSION_CREATED` event in one PostgreSQL transaction. This prevents partial writes and keeps Redis availability out of the POST request. The worker publishes the event to BullMQ using the submission ID as the job ID, claims the row using a renewable lease, runs Docker test cases, and saves the verdict under that lease.
- **Catalog.** Filter titles with case-insensitive literal substring matching, then apply optional difficulty and topic filters. Return a bounded page ordered by ID and count the matching rows in the same snapshot for accurate page numbers.
- **Identity.** Use Auth0 user access tokens so sign-in and credential management live with the identity provider. The backend uses `jose` to verify RS256 signatures against the configured issuer's public keys and checks issuer, API audience, expiry, and subject. The verified issuer and subject identify the owner. A caller-supplied `userId` has no effect. The status lookup matches both ID and owner, with the same 404 response for an absent or inaccessible row.
- **Execution access.** `GET /api/me` and `POST /api/submission` share the same configured allowlist check. A missing or empty allowlist denies new submissions. History and detail routes continue to use ownership checks independently of the allowlist.
- **Case visibility.** The public detail query selects input and expected output only for cases explicitly marked public. Order examples by configured position, then by ID to break ties. Hidden cases participate in judging, and their input, output, and metadata stay outside the API.
- **Results.** Clients poll the owner-only status endpoint. Derive `isFinal` from stored status so the API needs no second result field in storage. This supports old and new verdict rows with the same logic. Streaming and detailed verdicts require separate persistence and visibility decisions.

## API

Public routes support anonymous access. The permission and submission routes require `Authorization: Bearer <access-token>`. Route-generated errors use a JSON body with an `error` message. Denied submissions also include a machine-readable `code`.

| Route | Request | Success body | Route errors |
| --- | --- | --- | --- |
| `GET /api/problems` | Optional `q` (up to 100 characters), `difficulty`, `topic`, decimal `limit` (1–100, default 20), and nonnegative `offset` (default 0). Filter values use the Prisma enum names. | `200` with `{ problems: [{ id, title, difficulty, topics }], total, nextOffset }`. Missing difficulty is `null`; `nextOffset` is `null` on the last page. | `400` invalid filters or pagination, `500` internal error |
| `GET /api/problems/:id` | Problem ID in the path | `200` with `{ id, title, statement, timeLimitMs, memoryLimitMb, examples: [{ input, expectedOutput }] }`. With no public cases, `examples` is empty. | `404` problem unavailable, `500` internal error |
| `GET /api/me` | Authenticated user | `200` with `{ canSubmit }`. | `401` unauthorized |
| `POST /api/submission` | Invited user, JSON `{ problemId, code, language }`. Each field is a nonblank string. Languages are C++, Python, or JavaScript using `CPP`, `PYTHON`, or `JAVASCRIPT`, case insensitive. Code is saved as supplied. | `202` with `{ message, submissionId, status: "PENDING" }`. | `400` invalid fields or language, `401` unauthorized, `403` with `SUBMISSION_ACCESS_REQUIRED` for an authenticated user without execution access, `404` problem unavailable, `500` internal error |
| `GET /api/submission` | Optional `status` enum name, decimal `limit` (default 20, clamped to 50), and nonnegative `offset` (default 0) | `200` with owner-only `{ submissions: [{ id, status, isFinal, language, createdAt, problemId, problemTitle }], total, nextOffset }`, ordered by `createdAt` then `id` descending. | `400` invalid filters or pagination, `401` unauthorized, `500` internal error |
| `GET /api/submission/:id` | Submission ID in the path, optional `view=status` for polling | `200` with `{ submissionId, problemId, status, isFinal, language, createdAt, code }` for the owner. The status view omits `code`. | `400` invalid ID parameter, `401` unauthorized, `404` submission unavailable, `500` internal error |

Stop polling when `isFinal` is true. The active states are `PENDING` and `PROCESSING`. Final verdicts are `ACCEPTED`, `WRONG_ANSWER`, `TIME_LIMIT_EXCEEDED`, `MEMORY_LIMIT_EXCEEDED`, `OUTPUT_LIMIT_EXCEEDED`, `COMPILATION_ERROR`, `RUNTIME_ERROR`, and `SYSTEM_ERROR`. A `401` includes `WWW-Authenticate: Bearer`. Express can return its default error response for malformed JSON, bodies over its parser limit, and unmatched routes.

## Known limitations and backend dependencies

| Item | Follow-up needed |
| --- | --- |
| Legacy submission owners | Pre-auth rows use caller-supplied IDs. Any reassignment requires a verified mapping and a separate data decision. |
| Problem readiness and deletion | Submission creation checks that a problem exists. The schema has no foreign key from submissions to problems, and the worker still handles problems with zero test cases. Define a publication and deletion policy before adding problem management. |
| Result detail and streaming | Per-case verdicts, duration, and compiler diagnostics require worker persistence under the execution lease and an API policy for visibility, size, and retention. Streaming also needs an authenticated delivery contract. |
| Lost published jobs and retention | An automatic replay path or operator API would need coordinated queue and database rules. Failed jobs are retained as evidence for terminal recovery, so cleanup depends on a policy that preserves that evidence. |
| Runtime hardening | Worker cancellation and container overlap after lease loss are tracked in the worker handoff. Live Auth0 tenant sign-in remains outside the local regression. |

## Verification

The Phase 6 Mac regression passed all 23 tests with 157 assertions. It verified PostgreSQL transaction rollback, public case filtering, cross-user access rejection, and result polling. An authenticated HTTP submission reached ACCEPTED through the outbox, real PostgreSQL, Redis, BullMQ, and Docker. The test used local signing keys.

The developer also confirmed end-to-end in the local browser that an anonymous draft survives a real Auth0 sign-in redirect and verdict polling stops on `WRONG_ANSWER`. The live smoke test is separate from the automated regression.
