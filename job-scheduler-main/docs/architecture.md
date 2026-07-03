# Distributed Job Scheduler: Design & Architecture Document

This document outlines the detailed system architecture, database layout, concurrency locking strategy, state transitions, and design trade-offs chosen for the Distributed Background Job Scheduler.

---

## 1. System Architecture Diagram

The scheduler platform consists of three main components:
1. **Frontend Client (React SPA Dashboard)**: A visual panel displaying metrics, queue configurations, active worker arrays, job search filters, and log streams.
2. **API Control Plane (Express Server)**: Exposes authenticated REST endpoints, coordinates scheduled cron checks, sweeps dead workers, and manages the database.
3. **Worker Pool (Worker Client)**: A multi-threaded concurrency pool that polls queue channels, claims ready tasks atomically, logs attempt traces, and registers cluster heartbeats.

```mermaid
graph TB
    subgraph Client Layer
        WebUI[React SPA Dashboard]
    end

    subgraph API Control Plane
        API[Express HTTP API Server]
        CronCoord[Cron Job Coordinator]
        Sweeper[Dead Worker Sweeper]
    end

    subgraph Relational Database
        DB[(SQLite / Prisma DB)]
    end

    subgraph Worker Pool
        Worker1[Worker Node 1]
        Worker2[Worker Node 2]
        WorkerN[Worker Node N]
    end

    %% Client Interactions
    WebUI -->|REST APIs / JWT| API
    
    %% API Control Plane Processes
    API -->|Read / Write| DB
    CronCoord -->|Trigger Recurring Jobs| DB
    Sweeper -->|Offline Recovery| DB

    %% Worker Operations
    Worker1 -->|Atomic Claim & Heartbeat| DB
    Worker2 -->|Atomic Claim & Heartbeat| DB
    WorkerN -->|Atomic Claim & Heartbeat| DB

    style Client Layer fill:#111827,stroke:#374151,color:#fff
    style API Control Plane fill:#1e1b4b,stroke:#312e81,color:#fff
    style Relational Database fill:#064e3b,stroke:#065f46,color:#fff
    style Worker Pool fill:#180828,stroke:#3b0764,color:#fff
```

---

## 2. Job Lifecycle & State Transitions

A background task navigates through a series of deterministic states governed by success, retries, user actions, and error handling thresholds:

```mermaid
stateDiagram-v2
    [*] --> QUEUED : Immediate/Delayed submission
    [*] --> SCHEDULED : Recurring Cron submission
    
    SCHEDULED --> QUEUED : Cron Coordinator triggers schedule
    
    QUEUED --> CLAIMED : Worker polls & locks atomically
    CLAIMED --> RUNNING : Worker spawns runner thread
    
    RUNNING --> COMPLETED : Job executes successfully
    RUNNING --> QUEUED : Job fails (attempt < maxRetries)
    RUNNING --> FAILED : Job fails (attempt >= maxRetries)
    
    QUEUED --> CANCELLED : Manual admin cancellation
    SCHEDULED --> CANCELLED : Manual admin cancellation
    
    FAILED --> DeadLetterQueue : Pushed to DLQ
    DeadLetterQueue --> QUEUED : Manual Admin "Retry Job" triggers
    
    COMPLETED --> [*]
    CANCELLED --> [*]
    FAILED --> [*]
```

---

## 3. Database Schema & ER Diagram

We use SQLite mapped via Prisma. The schema is fully normalized up to 3NF.

```mermaid
erDiagram
    User ||--o{ OrganizationMember : "belongs to"
    Organization ||--o{ OrganizationMember : "hosts"
    Organization ||--o{ Project : "owns"
    Project ||--o{ Queue : "contains"
    Queue ||--o{ Job : "schedules"
    Queue ||--o{ ScheduledJob : "manages"
    Queue }|--|| RetryPolicy : "applies"
    Batch ||--o{ Job : "groups"
    Worker ||--o{ Job : "claims"
    Worker ||--o{ JobExecution : "runs"
    Worker ||--o{ WorkerHeartbeat : "records"
    Job ||--o{ JobExecution : "records"
    Job ||--o{ JobLog : "writes"
    Job ||--o| DeadLetterQueue : "routes to"
```

### Table Descriptions, PK, FK, and Cascades

1. **User / Organization / OrganizationMember**:
   - Establish multi-tenancy.
   - **FK Cascades**: Deleting a `User` or `Organization` cascades deletes to `OrganizationMember` entries.
2. **Project / Queue / RetryPolicy**:
   - Isolates queues inside projects. A queue defines priority and concurrency boundaries, and references a single `RetryPolicy`.
   - **FK Cascades**: Deleting a `Project` cascades down to delete all child `Queues` and associated `Jobs`.
3. **ScheduledJob**:
   - Stores cron schedules (`cronExpression`) and the evaluated `nextRunAt` timestamp. The coordinator triggers them without polluting the main `Job` queue with unused logs.
4. **Job**:
   - Tracks scheduling metadata, status, retry counts, and payload parameters. It maintains a nullable `parentJobId` referencing another `Job` for workflow dependencies.
5. **JobExecution / JobLog**:
   - Stores history of individual execution runs (attempt number, duration, started/finished time) and stdout/stderr stream text.
   - **FK Cascades**: Deleting a `Job` cascades deletes to all child `JobExecutions` and `JobLogs`.
6. **DeadLetterQueue (DLQ)**:
   - Stores jobs that permanently exhausted their retry policy. This separates running backlog from broken code.

### Database Indexing Strategy
- **`Job(status, scheduledAt)`**: Crucial. This composite index allows concurrent workers to instantly skip thousands of completed/failed jobs and retrieve the next queued item.
- **`Job(queueId, status)`**: Used to count running jobs in a queue to enforce concurrency limits.
- **`Worker(lastHeartbeatAt)`**: Used by the sweeper task to query dead worker nodes.
- **`ScheduledJob(nextRunAt, isActive)`**: Used by the cron coordinator to quickly fetch cron templates ready to trigger.

---

## 4. Concurrency & Locking Strategy

### The Atomic Claim Race Condition
In a distributed scheduler, multiple workers poll the database concurrently for ready jobs. If two workers query the database at the same time:
1. Worker A reads `Job ID 123` with status `QUEUED`.
2. Worker B reads `Job ID 123` with status `QUEUED` a millisecond later.
3. Worker A updates `Job ID 123` to `CLAIMED` and runs it.
4. Worker B updates `Job ID 123` to `CLAIMED` and runs it.
This results in duplicate executions, violating exactly-once processing guidelines.

### Our Solution: Relational Transaction Lock
We solve this by wrapping candidate selection and status update inside a serializable SQL transaction:

```typescript
return await prisma.$transaction(async (tx) => {
  // 1. Query candidate using raw SQL with dependency & concurrency joins
  const candidates = await tx.$queryRawUnsafe<any[]>(`
    SELECT j.id
    FROM "Job" j
    JOIN "Queue" q ON j."queueId" = q."id"
    WHERE j."status" = 'QUEUED'
      AND j."scheduledAt" <= ?
      AND q."isPaused" = 0
      -- Workflow Dependency Check: parent must be COMPLETED (if set)
      AND (j."parentJobId" IS NULL OR (
        SELECT p."status" FROM "Job" p WHERE p."id" = j."parentJobId"
      ) = 'COMPLETED')
      -- Queue Concurrency Check: running count must be less than limit
      AND (
        SELECT COUNT(*)
        FROM "Job" active
        WHERE active."queueId" = q."id"
          AND active."status" IN ('CLAIMED', 'RUNNING')
      ) < q."concurrencyLimit"
    ORDER BY q."priority" DESC, j."scheduledAt" ASC, j."createdAt" ASC
    LIMIT 1
  `, now.toISOString());

  if (!candidates || candidates.length === 0) return null;
  const jobId = candidates[0].id;

  // 2. Perform atomic update matching ID and double-checking status
  const job = await tx.job.update({
    where: { id: jobId, status: 'QUEUED' },
    data: {
      status: 'CLAIMED',
      workerId,
      claimedAt: now,
      runCount: { increment: 1 },
    },
    include: {
      queue: { include: { retryPolicy: true } }
    }
  });

  return job;
});
```

- **Why SQLite is naturally safe**: SQLite enforces a single-writer lock on the database database-wide. When a transaction writes, other transactions block. Hence, the select-then-update query is executed sequentially.
- **Why it scales to Postgres**: In PostgreSQL, the inner subquery can use `SELECT ... FOR UPDATE SKIP LOCKED` which locks the candidate row and forces other polling workers to skip to the next row, preventing collisions entirely!

---

## 5. Reliability Design Decisions & Trade-Offs

### 1. Polling vs. WebSockets for Workers
- **Polling (Chosen)**: Workers query the database every second. This pull-based approach makes workers self-paced. If a worker is overloaded, it stops polling, protecting it from crash exhaustion.
- **Push-based**: Pushing jobs via websockets is complex. If a worker goes offline, redispatching, network dropouts, and buffer overflows make it fragile.
- **Hybrid optimization**: We use a dynamic polling tick. If a job is claimed, the worker polls again *instantly* without sleeping. If no jobs are ready, it backs off to a 1000ms sleep.

### 2. Heartbeat Sweeper Task
Workers send a ping to `WorkerHeartbeat` every 5 seconds. The API control plane runs a sweeper task every 15 seconds:
- Any worker whose heartbeat is older than 15 seconds is marked `OFFLINE`.
- All `CLAIMED` or `RUNNING` jobs assigned to that worker are rescheduled by moving them back to `QUEUED` (incrementing attempt counter, or moving to DLQ if max retries exceeded).
- This handles worker network partitions and node crashes without leaving jobs stuck forever.
