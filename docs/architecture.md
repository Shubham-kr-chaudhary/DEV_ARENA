# DevArena Architecture

## 1. System Overview

DevArena is a competitive programming platform architected around six strictly separated concerns:

1. **Presentation (`apps/web`)**: Next.js 16 App Router serving server-rendered public pages and a client-heavy Coding Arena.
2. **Application & API (`apps/api`)**: Stateless Hono HTTP server handling authentication, authorization, input validation, rate limiting, and domain orchestration.
3. **Persistent Data (`PostgreSQL`)**: Authoritative relational datastore managed via Prisma ORM 7 (`@prisma/adapter-pg`).
4. **Asynchronous Queueing (`Amazon SQS`)**: Decouples submission and sample-run requests from code execution, providing retry management and dead-letter isolation.
5. **Judge Orchestration (`apps/judge-worker`)**: Independently scalable worker service that polls SQS, orchestrates compilation and test execution, compares outputs deterministically, and persists verdicts idempotently.
6. **Isolated Execution Sandbox**: Ephemeral, unprivileged, network-isolated Linux sandbox (`nsjail` / `bubblewrap` + cgroups v2 + seccomp-BPF on AWS Bottlerocket) where hostile user code is compiled and executed.

```mermaid
flowchart TB
    subgraph Presentation["Presentation Layer"]
        Browser["Developer / Admin Browser"]
        Web["apps/web (Next.js 16 App Router)"]
    end

    subgraph Application["Application & API Layer"]
        API["apps/api (Hono + Node.js 22)<br/>Auth, RBAC, Validation, Domain Services"]
    end

    subgraph DataAndMessaging["Persistence & Messaging Layer"]
        DB[("PostgreSQL 17<br/>Authoritative Store")]
        S3[("Amazon S3<br/>Avatars & Assets")]
        SQS["Amazon SQS<br/>Run & Submission Queues"]
        DLQ["Amazon SQS DLQ<br/>Poison Job Isolation"]
    end

    subgraph JudgeSubsystem["Judge Execution Subsystem"]
        Worker["apps/judge-worker<br/>Job Consumer & Output Comparator"]
        Sandbox["Ephemeral Sandbox<br/>Non-root, Network=None, Cgroups v2, Seccomp"]
    end

    Browser <-->|"HTTPS / Cookies"| Web
    Browser <-->|"HTTPS /api/v1/*"| API
    Web -->|"SSR Fetch"| API
    API <-->|"Prisma 7"| DB
    API <-->|"Presigned Access"| S3
    API -->|"Enqueue Job"| SQS
    SQS -.->|"Max Retries Exceeded"| DLQ
    SQS -->|"Long Polling"| Worker
    Worker <-->|"Read Tests / Persist Verdicts"| DB
    Worker -->|"Spawn Isolated Process Tree"| Sandbox
```

## 2. Workspace Boundaries

- Workspace Package: `apps/web` — Responsibility: Browser UI, SSR pages, Coding Arena — Allowed Internal Imports: `@devarena/api-contracts`, `@devarena/shared` — Forbidden Imports: `@devarena/config`, `@prisma/client`, `pg`, Node `child_process`
- Workspace Package: `apps/api` — Responsibility: HTTP transport, auth, RBAC, domain services, Prisma DB access, SQS producer — Allowed Internal Imports: `@devarena/api-contracts`, `@devarena/config`, `@devarena/shared` — Forbidden Imports: `apps/web`, `apps/judge-worker`, `child_process` for user code
- Workspace Package: `apps/judge-worker` — Responsibility: SQS consumer, language runners, sandbox orchestration, output comparison — Allowed Internal Imports: `@devarena/api-contracts`, `@devarena/config`, `@devarena/shared` — Forbidden Imports: `apps/web`, HTTP route controllers
- Workspace Package: `packages/api-contracts` — Responsibility: Browser-safe Zod request/response schemas and DTO types — Allowed Internal Imports: `@devarena/shared` — Forbidden Imports: `@devarena/config`, Prisma, Node-only modules, secrets
- Workspace Package: `packages/config` — Responsibility: Server and worker environment variable validation — Allowed Internal Imports: `@devarena/shared` — Forbidden Imports: Browser modules
- Workspace Package: `packages/shared` — Responsibility: Zero-dependency domain constants, enums, and pure TypeScript types — Allowed Internal Imports: None — Forbidden Imports: All external runtime packages

## 3. Non-Negotiable Architectural Invariants

1. **Zero API Code Execution**: `apps/api` must never compile or execute user-submitted code (`child_process.exec`, `eval`, `vm`, or shell interpolation are strictly prohibited).
2. **Authoritative Deterministic Judge**: Only `apps/judge-worker` can transition a submission to a terminal verdict (`ACCEPTED`, `WRONG_ANSWER`, etc.) based on deterministic test execution. AI features (Phase 14) are advisory only and never judge code.
3. **Hidden Test Case Opacity**: Hidden test cases (`isPublic = false`) are never returned by public problem endpoints or exposed in user-visible `SubmissionTestResult` payloads.
4. **Server-Trusted Configuration**: Language compile/run commands, time limits, memory limits, contest windows, user roles, and ratings are resolved exclusively on the server.
5. **Genuine Health & Readiness**:
   - `GET /health` verifies process liveness (`200 OK`).
   - `GET /ready` actively verifies downstream dependencies (`SELECT 1` against PostgreSQL) and returns `503 Service Unavailable` when dependencies are unreachable.
   - Graceful shutdown handlers (`SIGTERM`, `SIGINT`) stop accepting new requests/jobs and cleanly close database connections before exiting.

## Phases 6–8 Execution & Fail-Closed Sandbox Boundary

- `apps/api` persists validated `QUEUED` submissions and delegates enqueueing to `SubmissionQueuePort` (`NoOpSubmissionQueueAdapter` by default until AWS SQS is configured).
- `apps/judge-worker` orchestrates job validation, atomic claim, language runner execution, deterministic comparison, and verdict finalization via `SandboxExecutorPort` (`FailClosedSandboxExecutor` by default so untrusted code never runs on the host or in unrestricted Docker).
