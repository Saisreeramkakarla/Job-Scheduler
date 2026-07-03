import { Request, Response } from 'express';
import prisma from '../db';
import { AuthenticatedRequest } from '../middleware/auth';
import { z } from 'zod';

const createQueueSchema = z.object({
  name: z.string().min(2),
  priority: z.number().int().min(1).max(100),
  concurrencyLimit: z.number().int().min(1).max(500),
  retryPolicyId: z.string().uuid(),
});

const updateQueueSchema = z.object({
  priority: z.number().int().min(1).max(100).optional(),
  concurrencyLimit: z.number().int().min(1).max(500).optional(),
  retryPolicyId: z.string().uuid().optional(),
  isPaused: z.boolean().optional(),
});

export async function listQueues(req: Request, res: Response) {
  const { projectId } = req.params;

  try {
    const queues = await prisma.queue.findMany({
      where: { projectId },
      include: {
        retryPolicy: true,
        _count: {
          select: {
            jobs: true,
          },
        },
      },
    });

    return res.status(200).json(queues);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function createQueue(req: Request, res: Response) {
  const { projectId } = req.params;
  const authReq = req as AuthenticatedRequest;

  try {
    const { name, priority, concurrencyLimit, retryPolicyId } = createQueueSchema.parse(req.body);

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) return res.status(404).json({ error: 'Project not found' });

    // Verify retry policy exists
    const policy = await prisma.retryPolicy.findUnique({ where: { id: retryPolicyId } });
    if (!policy) return res.status(404).json({ error: 'Retry policy not found' });

    const queue = await prisma.queue.create({
      data: {
        name,
        priority,
        concurrencyLimit,
        projectId,
        retryPolicyId,
      },
      include: {
        retryPolicy: true,
      },
    });

    return res.status(201).json(queue);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: err.errors });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function updateQueue(req: Request, res: Response) {
  const { id } = req.params;

  try {
    const data = updateQueueSchema.parse(req.body);

    const queue = await prisma.queue.update({
      where: { id },
      data,
      include: {
        retryPolicy: true,
      },
    });

    return res.status(200).json(queue);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: err.errors });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getQueueStats(req: Request, res: Response) {
  const { id } = req.params;

  try {
    const queue = await prisma.queue.findUnique({
      where: { id },
    });
    if (!queue) return res.status(404).json({ error: 'Queue not found' });

    // Aggregate job counts by status
    const statusCounts = await prisma.job.groupBy({
      by: ['status'],
      where: { queueId: id },
      _count: {
        status: true,
      },
    });

    const counts = {
      QUEUED: 0,
      CLAIMED: 0,
      RUNNING: 0,
      COMPLETED: 0,
      FAILED: 0,
      CANCELLED: 0,
    };

    for (const group of statusCounts) {
      const status = group.status as keyof typeof counts;
      if (status in counts) {
        counts[status] = group._count.status;
      }
    }

    // Active concurrency count
    const activeJobs = counts.CLAIMED + counts.RUNNING;

    // Get average duration of completed executions
    const avgDuration = await prisma.jobExecution.aggregate({
      where: {
        job: { queueId: id },
        status: 'SUCCESS',
      },
      _avg: {
        durationMs: true,
      },
    });

    // DLQ count
    const dlqCount = await prisma.deadLetterQueue.count({
      where: { queueId: id },
    });

    return res.status(200).json({
      queueId: id,
      counts,
      activeJobs,
      concurrencyLimit: queue.concurrencyLimit,
      avgDurationMs: avgDuration._avg.durationMs || 0,
      dlqCount,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function listRetryPolicies(req: Request, res: Response) {
  try {
    const policies = await prisma.retryPolicy.findMany();
    return res.status(200).json(policies);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
