import express from 'express';
import cors from 'cors';
import routes from './routes';
import prisma from './db';
import parser from 'cron-parser';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// Log requests
app.use((req, res, next) => {
  console.log(`[API] ${req.method} ${req.url}`);
  next();
});

// Root check
app.get('/', (req, res) => {
  res.json({ message: 'Distributed Job Scheduler API is running' });
});

// API routes
app.use('/api', routes);

// Global error handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('[API Error]', err);
  res.status(500).json({ error: 'Internal server error' });
});

// Start background cron coordinator loop
async function runCronCoordinator() {
  try {
    const now = new Date();
    
    // Find active scheduled jobs whose time has arrived
    const readyJobs = await prisma.scheduledJob.findMany({
      where: {
        isActive: true,
        nextRunAt: { lte: now },
      },
      include: {
        queue: true,
      },
    });

    if (readyJobs.length > 0) {
      console.log(`[Cron Coordinator] Found ${readyJobs.length} scheduled jobs to trigger.`);
    }

    for (const sJob of readyJobs) {
      try {
        await prisma.$transaction(async (tx) => {
          // 1. Create the job instance
          const job = await tx.job.create({
            data: {
              queueId: sJob.queueId,
              name: sJob.name,
              payload: sJob.payload,
              status: 'QUEUED',
              scheduledAt: new Date(),
            },
          });

          // 2. Compute next execution time
          const interval = parser.parseExpression(sJob.cronExpression);
          const nextRunAt = interval.next().toDate();

          // 3. Update the scheduler rule
          await tx.scheduledJob.update({
            where: { id: sJob.id },
            data: {
              nextRunAt,
              updatedAt: new Date(),
            },
          });

          // 4. Log the trigger event
          await tx.jobLog.create({
            data: {
              jobId: job.id,
              message: `Recurring Job "${sJob.name}" automatically enqueued by Cron Coordinator. Next scheduled run: ${nextRunAt.toISOString()}`,
              level: 'INFO',
            },
          });
        });

        console.log(`[Cron Coordinator] Triggered scheduled job: ${sJob.name}`);
      } catch (err) {
        console.error(`[Cron Coordinator] Failed to trigger scheduled job: ${sJob.name}`, err);
      }
    }
  } catch (err) {
    console.error('[Cron Coordinator Error]', err);
  } finally {
    setTimeout(runCronCoordinator, 5000); // Check every 5 seconds
  }
}

// Start background worker sweeper loop
async function runWorkerSweeper() {
  try {
    const timeoutThreshold = new Date(Date.now() - 15000); // 15 seconds of inactivity

    // Find active/draining workers that haven't heartbeated recently
    const deadWorkers = await prisma.worker.findMany({
      where: {
        status: { in: ['ACTIVE', 'DRAINING'] },
        lastHeartbeatAt: { lt: timeoutThreshold },
      },
    });

    if (deadWorkers.length > 0) {
      console.log(`[Worker Sweeper] Detected ${deadWorkers.length} dead workers.`);
    }

    for (const worker of deadWorkers) {
      try {
        await prisma.$transaction(async (tx) => {
          // 1. Mark worker as offline
          await tx.worker.update({
            where: { id: worker.id },
            data: { status: 'OFFLINE' },
          });

          // 2. Find jobs claimed/running by this worker
          const strandedJobs = await tx.job.findMany({
            where: {
              workerId: worker.id,
              status: { in: ['CLAIMED', 'RUNNING'] },
            },
          });

          for (const job of strandedJobs) {
            // Log the recovery attempt
            await tx.jobLog.create({
              data: {
                jobId: job.id,
                message: `Worker "${worker.name}" went offline. Rescheduling job. Attempt ${job.runCount}/${job.maxRetries}`,
                level: 'WARN',
              },
            });

            // Check if job exceeded retries
            if (job.runCount >= job.maxRetries) {
              await tx.job.update({
                where: { id: job.id },
                data: {
                  status: 'FAILED',
                  finishedAt: new Date(),
                  errorMessage: 'Worker heartbeat timeout and retries exceeded.',
                },
              });

              // Push to DLQ
              await tx.deadLetterQueue.create({
                data: {
                  jobId: job.id,
                  queueId: job.queueId,
                  originalPayload: job.payload,
                  errorReason: 'Worker heartbeat timeout and retries exceeded.',
                },
              });
            } else {
              // Reschedule job
              await tx.job.update({
                where: { id: job.id },
                data: {
                  status: 'QUEUED',
                  workerId: null,
                  claimedAt: null,
                },
              });
            }
          }
        });
        
        console.log(`[Worker Sweeper] Worker offline recovery finished for: ${worker.name}`);
      } catch (err) {
        console.error(`[Worker Sweeper] Failed to clean up dead worker: ${worker.name}`, err);
      }
    }
  } catch (err) {
    console.error('[Worker Sweeper Error]', err);
  } finally {
    setTimeout(runWorkerSweeper, 15000); // Check every 15 seconds
  }
}

// Start Server and background tasks
const server = app.listen(PORT, () => {
  console.log(`[API Server] Running on http://localhost:${PORT}`);
  runCronCoordinator();
  runWorkerSweeper();
});
export default server;
