# Distributed Job Scheduler Platform

A production-inspired, highly reliable distributed job scheduling platform built using Node.js, Express, React (Vite), Prisma ORM, and SQLite. The system supports multi-tenant organization workspaces, queue limits, delayed jobs, recurring (cron) scheduling, parent-child workflow dependencies, Dead Letter Queues (DLQ), and a live monitoring dashboard.

![Dashboard Mockup](docs/assets/dashboard_mockup.png)

---

## 🏗️ System Architecture & Workflow

For a full breakdown of the database structures, design trade-offs, and logical flows, see the [Design & Architecture Documentation](docs/architecture.md).

### Logical Architecture Flow
```mermaid
graph TD
    User([User / Web UI]) -->|REST API & WebSockets| API[API Server]
    API -->|Read/Write| DB[(SQLite Database)]
    Worker1[Worker Node 1] -->|Poll & Claim / Heartbeat| DB
    Worker2[Worker Node 2] -->|Poll & Claim / Heartbeat| DB
    WorkerN[Worker Node N] -->|Poll & Claim / Heartbeat| DB
    
    subgraph Worker Process
        Poll[Polling Loop] -->|Atomic Claim| ClaimJob{Job Claimed?}
        ClaimJob -->|Yes| Exec[Job Executor]
        Exec -->|Succeed| Success[Mark Completed]
        Exec -->|Fail| Failure[Mark Failed / Retry / DLQ]
        Heartbeat[Heartbeat Loop] -->|Periodically Update Status| DB
    end
```

### Core Features
- **Atomic Database Claiming**: Multiple concurrent worker instances can poll the same database table safely. Transactional blocks ensure jobs are locked atomically with exactly-once delivery guarantees.
- **Workflow Dependencies**: Jobs can define a `parentJobId`. They will remain queued and won't be processed by any worker until the predecessor job transitions to `COMPLETED`.
- **Advanced Retry Backoffs**: Support for Fixed Delay, Linear Backoff, and Exponential Backoff retry equations configurable per queue.
- **Dead Letter Queue (DLQ)**: Hard failures (running out of retries) are isolated into a DLQ table for manual analysis and one-click re-enqueue retries from the dashboard.
- **Automatic Heartbeat & Crash Recovery**: Workers register heartbeats. A background sweeper automatically detects dead worker timeouts, sets their status to offline, and safely reschedules their active jobs.
- **Aesthetic Dark-Mode Dashboard**: View system metrics, throughput lines, create queues, submit tasks, monitor worker concurrency meters, and stream execution console logs live.

---

## 🛠️ Getting Started & Setup

### Prerequisites
- **Node.js**: v18.0.0 or higher (v24.13.0 recommended)
- **NPM**: v10.0.0 or higher

### Installation & Initialization

1. **Install dependencies** in the root, backend, and frontend directories:
   ```powershell
   # If running on Windows and experiencing spawn issues, override ComSpec first:
   $env:ComSpec = "C:\Windows\System32\cmd.exe"
   
   # Run installation inside the directories
   npm install --prefix backend
   npm install --prefix frontend
   npm install
   ```

2. **Run Database Migrations & Seeding**:
   This initializes the SQLite database schema (`backend/prisma/dev.db`) and seeds it with default admins, policies, and job queues.
   ```powershell
   $env:ComSpec = "C:\Windows\System32\cmd.exe"
   npm run db:migrate --prefix backend
   npm run db:seed --prefix backend
   ```

3. **Verify Installation**:
   Ensure all TypeScript codes compile successfully:
   ```powershell
   npm run build --prefix backend
   npm run build --prefix frontend
   ```

---

## 🚀 Running the Platform

To run the full stack concurrently, execute:
```powershell
$env:ComSpec = "C:\Windows\System32\cmd.exe"
npm run dev
```
This script launches:
- **API Server** (Port `5000`): Listens for REST requests, runs the cron scheduled task coordinator (polls every 5s), and cleans up dead workers (polls every 15s).
- **Background Worker** (concurrency limit = 5): Periodically polls the queue channels, claims tasks, executes simulation scripts, and posts heartbeats every 5s.
- **Frontend Dashboard** (Port `3000`): React SPA dashboard proxying `/api` requests to port 5000.

Open **[http://localhost:3000](http://localhost:3000)** in your browser.
- **Admin User**: `admin@scheduler.local`
- **Password**: `admin123`

---

## 🧪 Running Automated Tests

A comprehensive Jest integration and concurrency test suite verifies the API routes, JWT tokens, queue creation, job lifecycle state transitions, and concurrent atomic claims:
```powershell
$env:ComSpec = "C:\Windows\System32\cmd.exe"
npm run test
```
All tests clean up their sqlite workspace before/after run to remain fully reproducible.
