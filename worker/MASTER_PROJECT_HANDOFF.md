# Master project handoff

## Current architecture

`remote-code-executor` is an online judge for C++, Python, and JavaScript. The Express backend accepts submissions on `POST /api/submission` and serves status on `GET /api/submission/:id`. It writes the submission and transactional outbox event with Prisma and PostgreSQL. The Bun worker publishes to Redis/BullMQ, claims the submission with a renewable execution lease, runs language adapters in Docker, and saves the result with a fenced database update. The repository has a frontend directory. The worker phases did not review frontend behavior or add backend API endpoints.

## Verified during this work

| Area | Evidence |
|---|---|
| Baseline | Both services typechecked. The original Docker suite passed eight tests on the developer's Mac. PostgreSQL had two cases for Two Sum. A live C++ submission finished with one published event and an accepted verdict. |
| Ownership and orphan recovery | Six processor tests passed. Two tests against disposable PostgreSQL passed with 20 assertions, covering concurrent claims and recovery after expiry. Neon applied the eight migrations in the workspace and reported an up-to-date schema. A fresh C++ Two Sum submission reached accepted after the orphan recovery change. |
| Outbox dispatcher | Two dispatcher instances raced against real PostgreSQL with a fake queue. The test passed with 16 assertions, including stale-token checks on success and failure writes. |
| Legacy recovery | The disabled direct re-enqueue loop was removed. The worker typecheck and six processor tests passed afterward. |
| Failure paths | The isolated Redis outage and unavailable Docker socket test passed with 15 assertions. Redis publishing recovered, and a real BullMQ retry used a fake runner to persist accepted. |
| Logging | Structured worker, dispatcher, processor, and orphan-recovery events were added. The worker typecheck and six in-memory tests passed. |

Phase 6 repeated both service typechecks and the six in-memory tests successfully. It adds a regression run against disposable PostgreSQL and real Docker for persisted user verdicts. The developer confirmed the full Mac regression passed, including the Docker runner suite, isolated PostgreSQL migration status and integration tests, and a fresh Bruno submission.

## Operational limits

- A C++ batch can continue its internal test-case loop after the worker loses its lease. A container already running can overlap a replacement. The old token cannot save a verdict after ownership changes.
- The periodic recovery pass requires terminal evidence in Redis. Published jobs lost from Redis have no automatic replay. Newly failed jobs are retained and accumulate until an explicit cleanup policy is established.
- A five-second outbox publish timeout bounds the wait. Redis can still accept a request after that timeout. A stable BullMQ job ID and the execution claim limit duplicate effects.
- A live SIGTERM during execution, timed lease renewal, and a real BullMQ stall are unverified. Graceful drain and the terminal stall branch were reviewed in source.
- Richer per-case results, compiler diagnostics, and result streaming are future work. Public and hidden case visibility needs an API contract before persistence is expanded.
- The zero-byte `worker/C++` file is present and has no runtime role identified during the worker phases.

The archived phase decisions and verification details live in [DESIGN_NOTES.md](DESIGN_NOTES.md). The root README covers [worker setup](../README.md#worker-setup) and [integration tests](../README.md#integration-tests).
