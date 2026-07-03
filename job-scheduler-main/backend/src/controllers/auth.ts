import { Request, Response } from 'express';
import prisma from '../db';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { JWT_SECRET, AuthenticatedRequest } from '../middleware/auth';
import { z } from 'zod';

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  orgName: z.string().min(2).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export async function register(req: Request, res: Response) {
  try {
    const { email, password, orgName } = registerSchema.parse(req.body);

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Run in transaction to ensure consistency
    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
        },
      });

      const name = orgName || `${email.split('@')[0]}'s Org`;
      const org = await tx.organization.create({
        data: { name },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: 'ADMIN',
        },
      });

      // Create a default project
      const project = await tx.project.create({
        data: {
          name: 'Default Project',
          organizationId: org.id,
        },
      });

      // Create a default Fixed Delay retry policy if none exists
      let retryPolicy = await tx.retryPolicy.findFirst({
        where: { name: 'Default Fixed Delay' },
      });
      if (!retryPolicy) {
        retryPolicy = await tx.retryPolicy.create({
          data: {
            name: 'Default Fixed Delay',
            type: 'FIXED',
            delayMs: 2000,
            maxRetries: 3,
          },
        });
      }

      // Create a default queue
      await tx.queue.create({
        data: {
          name: 'default',
          projectId: project.id,
          retryPolicyId: retryPolicy.id,
          priority: 1,
          concurrencyLimit: 5,
        },
      });

      return { user, org };
    });

    const token = jwt.sign({ id: result.user.id, email: result.user.email }, JWT_SECRET, {
      expiresIn: '24h',
    });

    return res.status(201).json({
      token,
      user: { id: result.user.id, email: result.user.email },
      organization: result.org,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: err.errors });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function login(req: Request, res: Response) {
  try {
    const { email, password } = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        memberships: {
          include: {
            organization: true,
          },
        },
      },
    });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, {
      expiresIn: '24h',
    });

    const organization = user.memberships[0]?.organization || null;

    return res.status(200).json({
      token,
      user: { id: user.id, email: user.email },
      organization,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: err.errors });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getProfile(req: Request, res: Response) {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const user = await prisma.user.findUnique({
      where: { id: authReq.user.id },
      select: {
        id: true,
        email: true,
        memberships: {
          select: {
            role: true,
            organization: {
              select: {
                id: true,
                name: true,
                projects: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) return res.status(404).json({ error: 'User not found' });

    return res.status(200).json(user);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
