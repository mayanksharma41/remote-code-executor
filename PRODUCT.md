# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Software developers and students practising algorithmic coding problems in a web browser. They browse problems, write solutions in an in-browser editor, submit code, and read the verdict.

The narrower initial audience (for example, interview-preparation students, a class, or the public) remains undecided.

## Product Purpose

Provide an online judge for C++, Python, and JavaScript solutions evaluated against stored test cases in Docker runners. The core workflow is: browse a problem anonymously, write a solution, sign in through Auth0, submit, and receive a verdict without losing the draft.

## Positioning

The product combines public problem browsing and draft preservation across authentication with reliable asynchronous submission processing. Whether these UX and reliability mechanisms are the primary differentiator remains undecided; do not present a unique-market-position claim as established.

## Operating Context

The frontend uses React, TypeScript, Vite, React Router, the Auth0 React SDK, and CodeMirror. The backend and worker use Bun, Express, Prisma, PostgreSQL, Redis, BullMQ, and Docker.

Submissions and transactional outbox events are stored together in PostgreSQL. An outbox dispatcher publishes to BullMQ/Redis. Renewable worker ownership leases and fenced result writes prevent a stale worker from overwriting a verdict after ownership changes. Known lease and Docker isolation limits must remain documented.

Local frontend setup is documented in `frontend/README.md`, backend setup in `backend/README.md`, and worker setup in `worker/README.md`.

## Capabilities and Constraints

- Problem browsing is public and does not require sign-in.
- Submitting code and viewing submission status require authentication. Submission status is restricted to the authenticated owner.
- Public problem APIs must never expose hidden test cases or their expected outputs.
- Drafts are saved separately for each problem and language, including across Auth0 sign-in redirects. Signing in returns users to their work so they can review and submit it.
- Supported submission languages are C++, Python, and JavaScript.
- The current result contract provides submission status and whether that status is final. Polling stops on a final verdict; a failed status check can be retried for the existing submission.
- Richer per-test results, diagnostics, and execution telemetry remain undecided.
- Initial audience focus, longer-term product scope, and deployment target remain open decisions.

## Evidence on Hand

- Backend automated tests: `backend/submission.test.ts`.
- Worker processor, Docker execution, and integration tests: `worker/processors/submission-processor.test.ts`, `worker/execution/runner-check.test.ts`, and `worker/integration/`.
- `worker/MASTER_PROJECT_HANDOFF.md` records prior successful verification, including a real accepted C++ submission, and operational limits. This is historical evidence, not a claim that every check passes in the current environment.
- Frontend implementation and setup guidance: `frontend/src/` and `frontend/README.md`. The developer confirmed end-to-end in the browser that an anonymous draft survives a real Auth0 sign-in redirect and polling stops on `WRONG_ANSWER`.
- Established user counts, testimonials, benchmarks, pricing, and deployment claims are absent and must not be invented.

## Product Principles

- Let people inspect problems before asking them to authenticate.
- Preserve the user's code across language changes and sign-in.
- Make submission progress, final verdicts, and recoverable errors clear.
- Enforce submission ownership and protect hidden test data at the API boundary.
- Describe execution reliability and isolation with their documented limits.

## Accessibility & Inclusion

Respect reduced-motion preferences. Announce verdict updates through a live status region.
