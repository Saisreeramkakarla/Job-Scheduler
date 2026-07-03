import { Request, Response } from 'express';
import prisma from '../db';
import { AuthenticatedRequest } from '../middleware/auth';
import { z } from 'zod';

const createProjectSchema = z.object({
  name: z.string().min(2),
  organizationId: z.string().uuid(),
});

export async function listProjects(req: Request, res: Response) {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    // Get organizations the user belongs to
    const memberships = await prisma.organizationMember.findMany({
      where: { userId: authReq.user.id },
      select: { organizationId: true },
    });

    const orgIds = memberships.map((m) => m.organizationId);

    const projects = await prisma.project.findMany({
      where: { organizationId: { in: orgIds } },
      include: {
        queues: {
          select: {
            id: true,
            name: true,
            isPaused: true,
          },
        },
      },
    });

    return res.status(200).json(projects);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function createProject(req: Request, res: Response) {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { name, organizationId } = createProjectSchema.parse(req.body);

    // Verify user belongs to org
    const member = await prisma.organizationMember.findFirst({
      where: { userId: authReq.user.id, organizationId },
    });

    if (!member) {
      return res.status(403).json({ error: 'Access denied: not an organization member' });
    }

    const project = await prisma.project.create({
      data: {
        name,
        organizationId,
      },
    });

    return res.status(201).json(project);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: err.errors });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
