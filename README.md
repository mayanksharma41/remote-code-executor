# Remote Code Execution & Online Judge Platform

A web-based judge for C++, Python, and JavaScript. Anyone can browse the problem catalog and view public examples. Signed-in users can submit code, follow verdicts, and review their own submission history. The editor keeps a separate draft for each problem and language across sign-in redirects.

[PRODUCT.md](PRODUCT.md) describes the user workflow and access boundaries. [DESIGN.md](DESIGN.md) documents the interface conventions for the catalog, editor, and verdict states.

## Key engineering features

- **Isolated judging.** A Docker runner executes submissions against stored test cases. C++ is compiled once per submission, then the binary runs against each case.
- **Asynchronous execution.** The API commits the submission and its outbox event in one PostgreSQL transaction. A dispatcher publishes the event to BullMQ on Redis.
- **Worker ownership.** Renewable leases and token-checked writes prevent a worker that lost its lease from overwriting the active worker’s verdict.
- **Auth0 and submission privacy.** The API derives ownership from a verified access token. Owners can view their own history and source code. Public problem endpoints expose public examples only.
- **Resource limits.** The judge applies per-problem execution time and memory limits alongside CPU, process, input, and output limits.

## System architecture

```text
[React frontend] <---- JSON / HTTP ----> [Express API]
       |                                       |
       +---- sign-in ---> [Auth0]              | catalog, submissions, outbox
                                               v
                                     [PostgreSQL (NeonDB)]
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

The API responds with HTTP 202 after committing a submission. The dispatcher and judge worker run in the same worker service, with Redis carrying jobs between them. PostgreSQL stores the authoritative verdict. The frontend polls the API until `isFinal` is true.

## Tech stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, TypeScript, Vite, React Router, CodeMirror |
| Backend | Bun, Express, TypeScript, Prisma |
| Worker & sandboxing | Bun, TypeScript, Docker, GCC, Python, Node.js |
| Database & queue | PostgreSQL (NeonDB or a compatible instance), Redis, BullMQ |
| Auth & API testing | Auth0 React SDK, JOSE for JWT verification, Bruno, Bun test runner |

## Repository structure

```text
backend/                    Express API, Prisma schema, migrations, seeds, tests
frontend/                   React catalog, editor, verdicts, submission history
worker/                     Outbox dispatcher, BullMQ worker, Docker runners, tests
bruno/remote-code-executor/ Manual API collection
DESIGN.md                   Interface conventions and design tokens
PRODUCT.md                  User workflow, capabilities, and constraints
```

## Run locally

1. Set up PostgreSQL, apply migrations, seed the problem catalog, and start the [backend API](backend/README.md).
2. Start Redis and Docker, pull the language images, and start the [judge worker](worker/README.md).
3. Configure Auth0 and start the [React frontend](frontend/README.md).

The [backend README](backend/README.md#api-reference) covers the HTTP API and [Bruno collection](backend/README.md#bruno-api-collection). The [worker README](worker/README.md#integration-tests) covers the full local integration suite and runner isolation.
