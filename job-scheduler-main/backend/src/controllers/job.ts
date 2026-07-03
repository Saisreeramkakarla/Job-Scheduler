import { Request, Response } from 'express';
import prisma from '../db';
import { AuthenticatedRequest } from '../middleware/auth';
import { z } from 'zod';
import parser from 'cron-parser';

const createJobSchema = z.object({
  name: z.string().min(1),
  payload: z.any(),
  priority: z.number().int().min(1).max(100).optional(),
  scheduledAt: z.string().datetime().optional(), // For delayed jobs
  cronExpression: z.string().optional(), // For recurring jobs
  parentJobId: z.string().uuid().optional(), // For workflow dependencies
});

const createBatchSchema = z.object({
  name: z.string().min(1),
  queueId: z.string().uuid(),
  jobs: z.array(
    z.object({
      name: z.string().min(1),
      payload: z.any(),
      priority: z.number().int().min(1).max(100).optional(),
    })
  ).min(1),
});

export async function createJob(req: Request, res: Response) {
  const { queueId } = req.params;

  try {
    const { name, payload, priority, scheduledAt, cronExpression, parentJobId } = createJobSchema.parse(req.body);

    // Verify queue exists
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
    });
    if (!queue) return res.status(404).json({ error: 'Queue not found' });

    // Handle Recurring (Cron) Job
    if (cronExpression) {
      try {
        const interval = parser.parseExpression(cronExpression);
        const nextRunAt = interval.next().toDate();

        const scheduledJob = await prisma.scheduledJob.create({
          data: {
            queueId,
            name,
            payload: JSON.stringify(payload),
            cronExpression,
            nextRunAt,
          },
          include: {
            queue: true,
          },
        });

        return res.status(201).json({
          message: 'Recurring job scheduled successfully',
          type: 'RECURRING',
          scheduledJob,
        });
      } catch (cronErr) {
        return res.status(400).json({ error: 'Invalid cron expression' });
      }
    }

    // Verify parent job if provided
    if (parentJobId) {
      const parent = await prisma.job.findUnique({ where: { id: parentJobId } });
      if (!parent) return res.status(400).json({ error: 'Parent job dependency not found' });
    }

    // Handle Delayed or Immediate Job
    const parsedScheduledAt = scheduledAt ? new Date(scheduledAt) : new Date();

    const job = await prisma.job.create({
      data: {
        queueId,
        name,
        payload: JSON.stringify(payload),
        status: 'QUEUED',
        priority: priority || null,
        scheduledAt: parsedScheduledAt,
        parentJobId: parentJobId || null,
      },
    });

    return res.status(201).json({
      message: 'Job enqueued successfully',
      type: scheduledAt ? 'DELAYED' : 'IMMEDIATE',
      job,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: err.errors });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function createBatch(req: Request, res: Response) {
  try {
    const { name, queueId, jobs } = createBatchSchema.parse(req.body);

    const queue = await prisma.queue.findUnique({ where: { id: queueId } });
    if (!queue) return res.status(404).json({ error: 'Queue not found' });

    // Create Batch Header and Jobs in a transaction
    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.batch.create({
        data: {
          name,
          status: 'PROCESSING',
          totalJobs: jobs.length,
          completedJobs: 0,
          failedJobs: 0,
        },
      });

      const jobCreates = jobs.map((j) => {
        return tx.job.create({
          data: {
            queueId,
            batchId: batch.id,
            name: j.name,
            payload: JSON.stringify(j.payload),
            status: 'QUEUED',
            priority: j.priority || null,
            scheduledAt: new Date(),
          },
        });
      });

      const dbJobs = await Promise.all(jobCreates);
      return { batch, jobs: dbJobs };
    });

    return res.status(201).json(result);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: err.errors });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getJobDetails(req: Request, res: Response) {
  const { id } = req.params;

  try {
    const job = await prisma.job.findUnique({
      where: { id },
      include: {
        queue: {
          include: {
            retryPolicy: true,
          },
        },
        batch: true,
        executions: {
          orderBy: { startedAt: 'desc' },
          include: {
            worker: true,
          },
        },
        worker: true,
      },
    });

    if (!job) return res.status(404).json({ error: 'Job not found' });

    return res.status(200).json(job);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function listJobs(req: Request, res: Response) {
  const { queueId, status, search, page = '1', limit = '20', batchId } = req.query;

  const parsedPage = parseInt(page as string, 10);
  const parsedLimit = parseInt(limit as string, 10);
  const offset = (parsedPage - 1) * parsedLimit;

  try {
    const whereClause: any = {};

    if (queueId) whereClause.queueId = queueId as string;
    if (status) whereClause.status = status as string;
    if (batchId) whereClause.batchId = batchId as string;
    if (search) {
      whereClause.OR = [
        { name: { contains: search as string } },
        { payload: { contains: search as string } },
      ];
    }

    const total = await prisma.job.count({ where: whereClause });
    const jobs = await prisma.job.findMany({
      where: whereClause,
      include: {
        queue: true,
      },
      orderBy: { scheduledAt: 'desc' },
      skip: offset,
      take: parsedLimit,
    });

    return res.status(200).json({
      jobs,
      pagination: {
        total,
        page: parsedPage,
        limit: parsedLimit,
        totalPages: Math.ceil(total / parsedLimit),
      },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function retryJob(req: Request, res: Response) {
  const { id } = req.params;

  try {
    const job = await prisma.job.findUnique({
      where: { id },
      include: { dlqEntry: true },
    });
    if (!job) return res.status(404).json({ error: 'Job not found' });

    if (job.status !== 'FAILED' && job.status !== 'CANCELLED') {
      return res.status(400).json({ error: 'Only failed or cancelled jobs can be retried' });
    }

    // Re-enqueue the job
    await prisma.$transaction(async (tx) => {
      await tx.job.update({
        where: { id },
        data: {
          status: 'QUEUED',
          runCount: 0,
          scheduledAt: new Date(),
          errorMessage: null,
        },
      });

      // Remove from DLQ if exists
      if (job.dlqEntry) {
        await tx.deadLetterQueue.delete({
          where: { jobId: id },
        });
      }

      // Add log
      await tx.jobLog.create({
        data: {
          jobId: id,
          message: 'Job manually re-enqueued for retry.',
          level: 'INFO',
        },
      });
    });

    return res.status(200).json({ message: 'Job re-enqueued for retry' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function cancelJob(req: Request, res: Response) {
  const { id } = req.params;

  try {
    const job = await prisma.job.findUnique({ where: { id } });
    if (!job) return res.status(404).json({ error: 'Job not found' });

    if (job.status !== 'QUEUED' && job.status !== 'SCHEDULED') {
      return res.status(400).json({ error: 'Only queued or scheduled jobs can be cancelled' });
    }

    await prisma.$transaction(async (tx) => {
      await tx.job.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          finishedAt: new Date(),
        },
      });

      await tx.jobLog.create({
        data: {
          jobId: id,
          message: 'Job cancelled by user.',
          level: 'INFO',
        },
      });
    });

    return res.status(200).json({ message: 'Job cancelled successfully' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getJobLogs(req: Request, res: Response) {
  const { id } = req.params;

  try {
    const logs = await prisma.jobLog.findMany({
      where: { jobId: id },
      orderBy: { timestamp: 'asc' },
    });

    return res.status(200).json(logs);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function listScheduledJobs(req: Request, res: Response) {
  const { projectId } = req.query;

  try {
    const whereClause: any = {};
    if (projectId) {
      whereClause.queue = { projectId: projectId as string };
    }

    const scheduled = await prisma.scheduledJob.findMany({
      where: whereClause,
      include: {
        queue: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.status(200).json(scheduled);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function toggleScheduledJob(req: Request, res: Response) {
  const { id } = req.params;
  const { isActive } = req.body;

  if (typeof isActive !== 'boolean') {
    return res.status(400).json({ error: 'isActive must be a boolean' });
  }

  try {
    const scheduled = await prisma.scheduledJob.update({
      where: { id },
      data: { isActive },
    });
    return res.status(200).json(scheduled);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
