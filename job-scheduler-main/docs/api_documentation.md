# Distributed Job Scheduler: API Documentation

All endpoints are hosted under the base path `/api`. Endpoints marked with 🔒 require the client to supply a JWT token in the HTTP header:
`Authorization: Bearer <JWT_TOKEN_HERE>`

---

## 1. Authentication Control

### Register Workspace
- **URL**: `POST /auth/register`
- **Body**:
  ```json
  {
    "email": "admin@scheduler.local",
    "password": "admin123",
    "orgName": "Acme Corp"
  }
  ```
- **Response (201 Created)**:
  ```json
  {
    "token": "eyJhbGciOiJIUzI1NiIsIn...",
    "user": {
      "id": "1b4d545b-273a-48f1-a9f4-38d8fab3c705",
      "email": "admin@scheduler.local"
    },
    "organization": {
      "id": "409d57a9-8263-4ba0-80d5-bfd740f901cb",
      "name": "Acme Corp"
    }
  }
  ```

### User Login
- **URL**: `POST /auth/login`
- **Body**:
  ```json
  {
    "email": "admin@scheduler.local",
    "password": "admin123"
  }
  ```
- **Response (200 OK)**:
  ```json
  {
    "token": "eyJhbGciOiJIUzI1NiIsIn...",
    "user": {
      "id": "1b4d545b-273a-48f1-a9f4-38d8fab3c705",
      "email": "admin@scheduler.local"
    },
    "organization": {
      "id": "409d57a9-8263-4ba0-80d5-bfd740f901cb",
      "name": "Acme Corp"
    }
  }
  ```

### Get User Profile 🔒
- **URL**: `GET /auth/me`
- **Response (200 OK)**:
  ```json
  {
    "id": "1b4d545b-273a-48f1-a9f4-38d8fab3c705",
    "email": "admin@scheduler.local",
    "memberships": [
      {
        "role": "ADMIN",
        "organization": {
          "id": "409d57a9-8263-4ba0-80d5-bfd740f901cb",
          "name": "Acme Corp",
          "projects": [
            {
              "id": "a90dfb14-87cf-45e0-8fa3-eb140cdae918",
              "name": "Default Project"
            }
          ]
        }
      }
    ]
  }
  ```

---

## 2. Project & Queue Channels

### List Projects 🔒
- **URL**: `GET /projects`
- **Response (200 OK)**:
  ```json
  [
    {
      "id": "a90dfb14-87cf-45e0-8fa3-eb140cdae918",
      "name": "Default Project",
      "organizationId": "409d57a9-8263-4ba0-80d5-bfd740f901cb",
      "queues": [
        {
          "id": "eed41eab-2998-4774-86e5-6bfd740f1727",
          "name": "default",
          "isPaused": false
        }
      ]
    }
  ]
  ```

### Create Queue Channel 🔒
- **URL**: `POST /projects/:projectId/queues`
- **Body**:
  ```json
  {
    "name": "image-processing",
    "priority": 10,
    "concurrencyLimit": 3,
    "retryPolicyId": "e2fb01cb-8a62-4b21-8da3-dfcb40f1cdae"
  }
  ```
- **Response (210 Created)**:
  ```json
  {
    "id": "c1a01fb4-dcf1-45a0-8da1-ebda40c112fb",
    "projectId": "a90dfb14-87cf-45e0-8fa3-eb140cdae918",
    "name": "image-processing",
    "priority": 10,
    "concurrencyLimit": 3,
    "retryPolicyId": "e2fb01cb-8a62-4b21-8da3-dfcb40f1cdae",
    "isPaused": false
  }
  ```

### Modify Queue configuration 🔒
- **URL**: `PATCH /queues/:id`
- **Body** (all fields optional):
  ```json
  {
    "priority": 12,
    "concurrencyLimit": 5,
    "isPaused": true
  }
  ```
- **Response (200 OK)**: Returns updated Queue object.

### Fetch Queue Live Stats 🔒
- **URL**: `GET /queues/:id/stats`
- **Response (200 OK)**:
  ```json
  {
    "queueId": "c1a01fb4-dcf1-45a0-8da1-ebda40c112fb",
    "counts": {
      "QUEUED": 4,
      "CLAIMED": 0,
      "RUNNING": 1,
      "COMPLETED": 125,
      "FAILED": 2,
      "CANCELLED": 1
    },
    "activeJobs": 1,
    "concurrencyLimit": 3,
    "avgDurationMs": 1420.5,
    "dlqCount": 2
  }
  ```

---

## 3. Job Dispatch & Execution Control

### Submit Single Job 🔒
- **URL**: `POST /queues/:queueId/jobs`
- **Body**:
  ```json
  {
    "name": "successJob",
    "payload": {
      "durationMs": 1500,
      "fileUrl": "https://s3.com/img.jpg"
    },
    "priority": 20,
    "scheduledAt": "2026-07-02T15:00:00.000Z", // Optional delay ISO date
    "cronExpression": "*/10 * * * * *",        // Optional cron (makes it recurring)
    "parentJobId": "e0cf124b-dcf1-45ea-8bf4-9988fabda1c4" // Optional dependency
  }
  ```
- **Response (201 Created)**:
  ```json
  {
    "message": "Job enqueued successfully",
    "type": "IMMEDIATE",
    "job": {
      "id": "72b3917d-66e3-47b8-a1fa-1f527c0d25c4",
      "name": "successJob",
      "status": "QUEUED",
      "scheduledAt": "2026-07-02T12:00:00.000Z"
    }
  }
  ```

### Submit Batch Jobs 🔒
- **URL**: `POST /batches`
- **Body**:
  ```json
  {
    "name": "Morning Sync Batch",
    "queueId": "eed41eab-2998-4774-86e5-6bfd740f1727",
    "jobs": [
      { "name": "successJob", "payload": { "id": 1 } },
      { "name": "successJob", "payload": { "id": 2 }, "priority": 10 }
    ]
  }
  ```
- **Response (201 Created)**: Returns Batch details with job array.

### Get Job Details & Run History 🔒
- **URL**: `GET /jobs/:id`
- **Response (200 OK)**:
  ```json
  {
    "id": "72b3917d-66e3-47b8-a1fa-1f527c0d25c4",
    "name": "successJob",
    "status": "COMPLETED",
    "runCount": 1,
    "maxRetries": 3,
    "payload": "{\"durationMs\":1500}",
    "executions": [
      {
        "id": "exec-abc123d",
        "status": "SUCCESS",
        "startedAt": "2026-07-02T12:00:01.000Z",
        "finishedAt": "2026-07-02T12:00:02.500Z",
        "durationMs": 1500,
        "worker": {
          "name": "Worker Node (worker-xy12)"
        }
      }
    ]
  }
  ```

### Retry Failed/Cancelled Job 🔒
- **URL**: `POST /jobs/:id/retry`
- **Response (200 OK)**: `{"message": "Job re-enqueued for retry"}`

### Cancel Queued/Scheduled Job 🔒
- **URL**: `POST /jobs/:id/cancel`
- **Response (200 OK)**: `{"message": "Job cancelled successfully"}`

---

## 4. Monitoring & Telemetry

### List Connected Workers 🔒
- **URL**: `GET /workers`
- **Response (200 OK)**:
  ```json
  [
    {
      "id": "worker-xy12",
      "name": "Worker Node (worker-xy12)",
      "status": "ACTIVE",
      "concurrencyLimit": 5,
      "lastHeartbeatAt": "2026-07-02T12:01:45.000Z",
      "activeJobsCount": 1
    }
  ]
  ```

### System Performance metrics 🔒
- **URL**: `GET /system/metrics`
- **Response (200 OK)**:
  ```json
  {
    "jobCounts": {
      "total": 312,
      "completed": 298,
      "failed": 4,
      "queued": 8,
      "running": 2,
      "dlq": 4
    },
    "workerCounts": {
      "active": 1
    },
    "avgExecutionDurationMs": 1280.4,
    "throughputLast24h": 142
  }
  ```
