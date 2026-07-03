import { Request, Response } from 'express';
import prisma from '../db';

export async function listWorkers(req: Request, res: Response) {
  try {
    const workers = await prisma.worker.findMany({
      include: {
        _count: {
          select: {
            jobs: {
              where: { status: { in: ['CLAIMED', 'RUNNING'] } },
            },
          },
        },
      },
      orderBy: { lastHeartbeatAt: 'desc' },
    });

    const formattedWorkers = workers.map((w) => ({
      id: w.id,
      name: w.name,
      status: w.status,
      concurrencyLimit: w.concurrencyLimit,
      lastHeartbeatAt: w.lastHeartbeatAt,
      activeJobsCount: w._count.jobs,
    }));

    return res.status(200).json(formattedWorkers);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getSystemMetrics(req: Request, res: Response) {
  try {
    const totalJobs = await prisma.job.count();
    const completedJobs = await prisma.job.count({ where: { status: 'COMPLETED' } });
    const failedJobs = await prisma.job.count({ where: { status: 'FAILED' } });
    const queuedJobs = await prisma.job.count({ where: { status: 'QUEUED' } });
    const runningJobs = await prisma.job.count({ where: { status: { in: ['CLAIMED', 'RUNNING'] } } });

    const activeWorkers = await prisma.worker.count({
      where: {
        status: { in: ['ACTIVE', 'DRAINING'] },
        lastHeartbeatAt: { gte: new Date(Date.now() - 15000) }, // heartbeated in last 15s
      },
    });

    const dlqCount = await prisma.deadLetterQueue.count();

    // Query average job execution time
    const avgDuration = await prisma.jobExecution.aggregate({
      where: { status: 'SUCCESS' },
      _avg: { durationMs: true },
    });

    // Query recently completed jobs (last 24 hours) for throughput visualization
    const completedLast24h = await prisma.job.count({
      where: {
        status: 'COMPLETED',
        finishedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });

    return res.status(200).json({
      jobCounts: {
        total: totalJobs,
        completed: completedJobs,
        failed: failedJobs,
        queued: queuedJobs,
        running: runningJobs,
        dlq: dlqCount,
      },
      workerCounts: {
        active: activeWorkers,
      },
      avgExecutionDurationMs: avgDuration._avg.durationMs || 0,
      throughputLast24h: completedLast24h,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
