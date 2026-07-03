import prisma from './db';
import { executeJob } from './jobRunner';

const workerId = `worker-${Math.random().toString(36).substring(2, 9)}`;
const workerName = `Worker Node (${workerId})`;
const concurrencyLimit = 5;

// Active job trackers
const activeJobs = new Map<string, Promise<void>>();
let isDraining = false;

async function registerWorker() {
  console.log(`[Worker] Registering worker ${workerName}...`);
  await prisma.worker.upsert({
    where: { id: workerId },
    update: {
      status: 'ACTIVE',
      concurrencyLimit,
      lastHeartbeatAt: new Date(),
    },
    create: {
      id: workerId,
      name: workerName,
      status: 'ACTIVE',
      concurrencyLimit,
      lastHeartbeatAt: new Date(),
    },
  });
  console.log(`[Worker] Registered successfully! ID: ${workerId}`);
}

async function sendHeartbeat() {
  if (isDraining) return;
  try {
    const now = new Date();
    await prisma.$transaction([
      prisma.worker.update({
        where: { id: workerId },
        data: {
          lastHeartbeatAt: now,
          status: 'ACTIVE',
        },
      }),
      prisma.workerHeartbeat.create({
        data: {
          workerId,
          timestamp: now,
          status: 'ACTIVE',
          activeJobsCount: activeJobs.size,
        },
      }),
    ]);
  } catch (err) {
    console.error('[Worker Heartbeat Error]', err);
  } finally {
    setTimeout(sendHeartbeat, 5000); // Heartbeat every 5 seconds
  }
}

// Atomic poll and claim job execution
async function claimNextJob(): Promise<any> {
  const now = new Date();
  try {
    return await prisma.$transaction(async (tx) => {
      // Find candidate job matching scheduling, pause state, parent job dependencies, and concurrency limits
      const candidates = await tx.$queryRawUnsafe<any[]>(`
        SELECT j.id
        FROM "Job" j
        JOIN "Queue" q ON j."queueId" = q."id"
        WHERE j."status" = 'QUEUED'
          AND j."scheduledAt" <= ?
          AND q."isPaused" = 0
          AND (j."parentJobId" IS NULL OR (
            SELECT p."status" FROM "Job" p WHERE p."id" = j."parentJobId"
          ) = 'COMPLETED')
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

      // Update candidate status to CLAIMED
      const job = await tx.job.update({
        where: { id: jobId, status: 'QUEUED' },
        data: {
          status: 'CLAIMED',
          workerId,
          claimedAt: now,
          runCount: { increment: 1 },
        },
        include: {
          queue: {
            include: {
              retryPolicy: true,
            },
          },
        },
      });

      return job;
    });
  } catch (err) {
    // If a transaction serializability collision happens, simply return null and retry next tick
    return null;
  }
}

async function runJob(job: any) {
  const executionId = `exec-${Math.random().toString(36).substring(2, 9)}`;
  const startedAt = new Date();

  console.log(`[Worker] [${job.name}] Claimed job ${job.id}. Starting execution...`);

  // Create log handler helper
  const logMsg = async (message: string, level: 'INFO' | 'WARN' | 'ERROR' = 'INFO') => {
    try {
      await prisma.jobLog.create({
        data: {
          jobId: job.id,
          executionId,
          message,
          level,
          timestamp: new Date(),
        },
      });
      console.log(`[${job.name}] [${level}] ${message}`);
    } catch (err) {
      console.error('Failed to write job log:', err);
    }
  };

  // Create JobExecution record and update Job status to RUNNING
  let execution = await prisma.jobExecution.create({
    data: {
      id: executionId,
      jobId: job.id,
      workerId,
      status: 'RUNNING',
      startedAt,
      attemptNumber: job.runCount,
    },
  });

  await prisma.job.update({
    where: { id: job.id },
    data: { status: 'RUNNING' },
  });

  let succeeded = false;
  let errorMsg = '';

  try {
    await executeJob(job.id, executionId, job.name, job.payload, logMsg);
    succeeded = true;
  } catch (err: any) {
    succeeded = false;
    errorMsg = err.message || 'Unknown execution error';
    await logMsg(`Execution failed: ${errorMsg}`, 'ERROR');
  }

  const finishedAt = new Date();
  const durationMs = finishedAt.getTime() - startedAt.getTime();

  // Handle post-execution lifecycle inside transaction
  await prisma.$transaction(async (tx) => {
    if (succeeded) {
      // 1. Update Job status
      await tx.job.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          finishedAt,
        },
      });

      // 2. Update Execution status
      await tx.jobExecution.update({
        where: { id: executionId },
        data: {
          status: 'SUCCESS',
          finishedAt,
          durationMs,
        },
      });

      await tx.jobLog.create({
        data: {
          jobId: job.id,
          executionId,
          message: 'Job completed successfully.',
          level: 'INFO',
        },
      });

      // 3. Update Batch details if enqueued under one
      if (job.batchId) {
        const batch = await tx.batch.findUnique({ where: { id: job.batchId } });
        if (batch) {
          const completedJobs = batch.completedJobs + 1;
          const status = completedJobs + batch.failedJobs === batch.totalJobs ? 'COMPLETED' : 'PROCESSING';
          await tx.batch.update({
            where: { id: job.batchId },
            data: { completedJobs, status },
          });
        }
      }
    } else {
      // Handle Failure & Retry Policy calculations
      await tx.jobExecution.update({
        where: { id: executionId },
        data: {
          status: 'FAILED',
          finishedAt,
          durationMs,
          errorMessage: errorMsg,
        },
      });

      const maxRetries = job.maxRetries;
      const policy = job.queue.retryPolicy;

      if (job.runCount < maxRetries) {
        // Compute Delay backoff
        let delayMs = policy.delayMs;
        if (policy.type === 'LINEAR') {
          delayMs = policy.delayMs * job.runCount;
        } else if (policy.type === 'EXPONENTIAL') {
          delayMs = policy.delayMs * Math.pow(policy.backoffFactor, job.runCount - 1);
        }

        const scheduledAt = new Date(Date.now() + delayMs);

        await tx.job.update({
          where: { id: job.id },
          data: {
            status: 'QUEUED',
            scheduledAt,
            workerId: null,
            claimedAt: null,
            errorMessage: errorMsg,
          },
        });

        await tx.jobLog.create({
          data: {
            jobId: job.id,
            executionId,
            message: `Job execution failed. Rescheduled for retry in ${delayMs}ms at ${scheduledAt.toISOString()} (Attempt ${job.runCount}/${maxRetries})`,
            level: 'WARN',
          },
        });
      } else {
        // Permanently failed. Route to DLQ
        await tx.job.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            finishedAt,
            errorMessage: errorMsg,
          },
        });

        await tx.deadLetterQueue.create({
          data: {
            jobId: job.id,
            queueId: job.queueId,
            originalPayload: job.payload,
            errorReason: errorMsg,
            failedAt: finishedAt,
          },
        });

        await tx.jobLog.create({
          data: {
            jobId: job.id,
            executionId,
            message: `Job exceeded maximum retry limit of ${maxRetries}. Moved to Dead Letter Queue (DLQ).`,
            level: 'ERROR',
          },
        });

        // Update Batch details
        if (job.batchId) {
          const batch = await tx.batch.findUnique({ where: { id: job.batchId } });
          if (batch) {
            const failedJobs = batch.failedJobs + 1;
            const status = batch.completedJobs + failedJobs === batch.totalJobs ? 'FAILED' : 'PROCESSING';
            await tx.batch.update({
              where: { id: job.batchId },
              data: { failedJobs, status },
            });
          }
        }
      }
    }
  });

  console.log(`[Worker] Finished processing job ${job.id}`);
}

async function pollingLoop() {
  if (isDraining) return;

  // Ensure we don't exceed our concurrency capacity
  if (activeJobs.size >= concurrencyLimit) {
    // Wait for concurrency slot to open
    setTimeout(pollingLoop, 100);
    return;
  }

  const job = await claimNextJob();

  if (job) {
    const jobPromise = runJob(job)
      .catch((err) => console.error('[Worker Execution Crash]', err))
      .finally(() => {
        activeJobs.delete(job.id);
        // Instantly poll again when a job has finished to keep high throughput
        pollingLoop();
      });

    activeJobs.set(job.id, jobPromise);

    // Concurrently try to claim more jobs up to limit
    pollingLoop();
  } else {
    // No job available, back off and sleep for 1 second
    setTimeout(pollingLoop, 1000);
  }
}

// Graceful shutdown handling
async function shutdown(signal: string) {
  console.log(`[Worker] Received ${signal}. Starting graceful shutdown...`);
  isDraining = true;

  // Mark worker as draining/offline
  try {
    await prisma.worker.update({
      where: { id: workerId },
      data: { status: 'DRAINING' },
    });
  } catch (err) {
    console.error('Failed to update status on shutdown:', err);
  }

  if (activeJobs.size > 0) {
    console.log(`[Worker] Waiting for ${activeJobs.size} active jobs to complete...`);
    // Wait for up to 10 seconds
    const timeout = new Promise((resolve) => setTimeout(resolve, 10000));
    await Promise.race([Promise.all(Array.from(activeJobs.values())), timeout]);
  }

  // Set status offline before exit
  try {
    await prisma.worker.update({
      where: { id: workerId },
      data: { status: 'OFFLINE' },
    });
    console.log('[Worker] Graceful shutdown complete. Offlined.');
  } catch (err) {
    console.error('Failed to set offline status:', err);
  } finally {
    await prisma.$disconnect();
    process.exit(0);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

async function start() {
  await registerWorker();
  await sendHeartbeat();
  console.log(`[Worker] Polling for jobs with concurrency limit of ${concurrencyLimit}...`);
  pollingLoop();
}

start().catch((err) => {
  console.error('[Worker Boot Error]', err);
  process.exit(1);
});
