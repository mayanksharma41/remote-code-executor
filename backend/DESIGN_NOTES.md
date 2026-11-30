# Backend design notes

## Phase 1 · Submission API baseline

The Express app factory accepts a database client so HTTP tests can bind to a random loopback port and exercise the existing submission routes. The entry point creates Prisma, starts the server, and handles shutdown. The route paths, response bodies, and transaction logic were carried over from the original entry point.

- **Verified:** Five HTTP tests passed, covering submission creation, invalid input, status lookup, unknown submission IDs, and a simulated outbox failure.
- **Verified:** On the developer's Mac, all eight migrations applied to disposable PostgreSQL and all six backend tests passed with 24 assertions. A real foreign-key failure rolled back the submission, while a successful request committed both rows.

### How to explain this

1. The app factory accepts a database client so the existing HTTP routes can be tested independently.
2. The server entry point configures Prisma and manages startup and shutdown.
3. HTTP tests cover submission creation, validation, status lookup, and failure responses.
4. A disposable PostgreSQL test confirms that submission and outbox writes commit together.
5. The same test confirms that an outbox insert failure rolls back the submission.
