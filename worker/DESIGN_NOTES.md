# Worker design notes

## Phase 0 · Baseline

Both TypeScript checks passed. From the developer's terminal, Prisma reported seven migrations and an up-to-date schema, `two-sum` had two test cases, and the eight Docker runner tests passed. Local Redis answered a ping. The live C++ submission finished as `ACCEPTED`; PostgreSQL showed one `PUBLISHED` outbox event with zero failed attempts, and the supplied log excerpt showed one BullMQ receipt and completion.

The baseline request reused existing problem data. The session initially could not access Neon or the Docker socket, so runtime checks used the developer's terminal. The developer closed Phase 0 and skipped the staged observation. The intermediate outbox states and the standalone memory-limit and C++ output-limit checks were not directly verified.

### Five-line interview summary

1. We typechecked the backend and worker before changing the processor.
2. We checked migration status and confirmed Two Sum had two stored test cases.
3. We ran the eight Docker runner tests.
4. A real C++ submission reached BullMQ and finished as accepted.
5. We confirmed the final submission and outbox rows in PostgreSQL.

## Phase 1 · Processor ownership (complete)

The processor uses a conditional PostgreSQL update to claim a submission. Each claim has a token and renewable expiry. A competing delivery delays until the lease can be checked again. Verdict and failure writes require the current unexpired token. An owned retryable failure releases the claim, and a subsequent delivery can reclaim an expired claim. Neon applied the additive migration and reported eight migrations with an up-to-date schema.

The status-only approach could not distinguish an active owner from a crashed one. A separate Redis execution lock would add coordination with PostgreSQL for verdict writes. The submission row now holds the ownership state and verdict together.

The worker typecheck and six in-memory processor tests passed. A fresh live C++ submission reached accepted and completed. The processor tests use a fake Prisma client and fake runners. A separate integration suite uses two independent Prisma clients and a disposable local PostgreSQL container. It checks one concurrent claim and terminal recovery before and after lease expiry, with fake runner and queue calls. The developer's Mac applied all eight migrations to the disposable PostgreSQL container and passed both integration tests with 20 assertions. After the orphan recovery changes, a fresh C++ Two Sum submission published through the outbox, ran both test cases, reached ACCEPTED, and completed in BullMQ. Timed heartbeat renewal and recovery after a real BullMQ stall remain unverified.

The processor checks known lease loss or local expiry before each Python or JavaScript test case and before invoking the C++ runner. The C++ runner owns its internal case loop and has no processor-driven stop between its containers. An already running container can outlive the lease and overlap a replacement. The token fences verdict writes. A later runner change could add a shouldContinue callback between C++ cases and a cancellation signal for in-flight containers. Strict non-overlap would also need a way to confirm the old container stopped before starting a replacement.

A recovery pass runs at startup and every 15 seconds. It checks the canonical job's failed state in Redis and uses one PostgreSQL update to set SYSTEM_ERROR and clear ownership if the submission is pending or processing and the lease is missing or expired. A live lease is reconsidered on subsequent passes. The outbox retains new failed jobs so a restart does not erase terminal evidence. Older failed jobs can disappear under their original retention settings. A missing Redis job supplies no terminal evidence. Retention grows Redis usage, and manual retries or job recreation must be coordinated with recovery because Redis and PostgreSQL are checked separately.

### Five-line interview summary

1. A conditional update grants one execution token for the submission.
2. The owner renews its lease while work is active.
3. Another delivery waits for a live lease or claims an expired one.
4. Verdict writes require the current token and an unexpired lease.
5. A retryable failure releases the claim, and terminal recovery revisits failed jobs after the lease expires.

## Phase 2 · Outbox dispatcher hardening (complete)

Each outbox claim now gets its own timestamp and lease. The current claim token is required to record publication or schedule a retry. A five-second publish timeout bounds the wait for Redis but does not cancel the Redis operation. The stable BullMQ job ID deduplicates while the job is retained. Submission ownership and final-status checks protect the execution path if a duplicate is later delivered.

The dispatcher emits a dedicated log alert at ten recorded failures and continues retrying with capped exponential backoff. A terminal outbox status would require a migration and a replay procedure and could stop recovery after a prolonged Redis outage. The alert requires log monitoring to notify an operator.

An isolated PostgreSQL test races two dispatchers for a due event and an expired claim, then checks that an obsolete token cannot record success or schedule a retry. The worker typecheck passed. The PostgreSQL test passed on the developer's Mac with 16 assertions.

### Five-line interview summary

1. Each due or expired outbox event is claimed with one conditional update.
2. The claim token fences both the publication record and the retry update.
3. A timed-out Redis call may still succeed, so delivery can be repeated.
4. The stable job ID and processor claim protect against repeated deliveries.
5. Repeated publishing failures raise an alert while retries continue.

## Phase 3 · Stale submission recovery

Removed the previously disabled, age-based worker reconciliation loop and its enable flag. It could recreate a Redis job directly from a submission row and set SYSTEM_ERROR without checking execution lease ownership. Leaving the code disabled would preserve an unsafe switch. Replaying through the outbox could support repair after queue data loss, but requires explicit rules for finding and replaying missing jobs. Normal delivery continues through the outbox. BullMQ handles redelivery, the processor can reclaim an expired lease, and terminal orphan recovery handles a retained failed job.

If Redis loses a previously published job and the submission has no final verdict, automatic replay is unavailable. An operator needs to investigate such a row before replaying it.

### Five-line interview summary

1. The outbox remains the worker service's publisher for new submissions.
2. BullMQ handles retries and stalled-job redelivery.
3. The processor can reclaim an expired submission lease on redelivery.
4. Terminal recovery checks for a retained failed job before writing a verdict.
5. A missing Redis job requires investigation before replay.

## Phase 4 · Failure paths and shutdown (complete)

The terminal orphan pass now skips Redis reads when its connection is offline and uses the bounded dispatcher connection when ready. Shutdown stops the dispatcher and new recovery passes, drains active BullMQ work, waits for the active recovery pass, and closes the queue before disconnecting the shared Redis clients. Waiting for an orphan read on the worker's infinitely retrying connection or sending QUIT over a disconnected connection could otherwise delay shutdown. Force-closing the worker was avoided because it would stop waiting for running work.

On SIGTERM, a healthy worker lets the active job finish, keeps its execution lease alive during processing, and lets the Docker runner clean up in its finally block. An abrupt termination, a signal deadline, or a Docker outage can prevent cleanup. A Redis outage during an active job may also delay graceful draining. For cleanup, inventory the judge's oj-runner- container names, check creation times and active ownership, and select individual confirmed orphan IDs only. No automated Docker cleanup was added and no containers were removed.

The isolated regression checks that a refused Redis connection returns the event to PENDING and records an attempt and error, then publishes it once a disposable Redis server is available. The first real Docker runner call is directed to an unavailable socket. BullMQ retries, a fake runner succeeds on the second attempt, and PostgreSQL stores ACCEPTED. The worker typecheck passed. The isolated regression passed on the developer's Mac with 15 assertions after all eight migrations applied. SIGTERM during a live submission was reviewed in source and was not executed in this regression.

### Five-line interview summary

1. The outbox retains and retries events when Redis is unavailable.
2. A Docker startup failure releases the submission claim for a BullMQ retry.
3. SIGTERM stops new work and drains current jobs.
4. The runner normally removes its own container when execution ends.
5. Abrupt termination or a Docker outage can leave a container that needs inspection.

## Phase 5 · Observability and result detail

Worker-level events are now one JSON object per line. Submission, BullMQ job, and outbox event IDs connect the publish, claim, retry, and verdict paths. Attempts are one-based for active processing. Claim logs include only the first eight characters of the generated ownership token. Lifecycle logs omit raw exceptions, source code, testcase contents, and compiler output. Protected runners retain their existing diagnostics. The worker typecheck and six processor tests passed with JSON logging enabled.

A later result model could store submission-level compile diagnostics and a per-case verdict and duration keyed by submission and testcase position. Persist the results and terminal verdict together under the owning execution token. The API contract should explicitly define which public-case details clients can see and which hidden-case details stay server-side. Compiler output and stderr need size limits and an access and retention policy. No result fields or endpoints were added. Storing these details in unbounded logs would make them harder to secure and query.

### Five-line interview summary

1. JSON events connect the outbox, job attempts, ownership, and final verdict.
2. Submission and job IDs let an operator follow a single run.
3. Short token prefixes distinguish claims without exposing full tokens.
4. Worker lifecycle logs omit source, testcase data, and raw exceptions.
5. Richer results need an explicit storage model and API contract.

## Phase 6 · Documentation and final regression (complete)

The root README documents the [outbox and execution flow](../README.md#system-architecture), [worker environment](../README.md#worker-setup), and [checks](../README.md#backend-and-worker-checks). The master handoff records verified behavior, historical checks, and limitations. The empty C++ file remains in place. The isolated launcher now checks migration status and exercises persisted user verdicts through real runners, including Python memory exhaustion and C++ output limiting. Testing only runner flags would leave the processor's verdict mapping unverified. These fixtures run on disposable PostgreSQL and use the existing runner code. Both service typechecks and six in-memory tests passed in the final workspace. The developer confirmed the final Docker runner suite, isolated PostgreSQL regression and migration status, and fresh Bruno submission all passed on the Mac.

### Five-line interview summary

1. The README describes how the worker starts and consumes work. Phase 4 records how it shuts down.
2. The handoff records the evidence behind each phase and the open limitations.
3. The isolated regression applies and checks the same eight migrations.
4. Real runner tests check whether the processor stores the expected verdicts.
5. A fresh Bruno run checks the backend, outbox, queue, runner, and database together.
