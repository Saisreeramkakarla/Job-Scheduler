import request from 'supertest';
import prisma from '../db';
import server from '../index'; // import the Express app instance

let token: string = '';
let projectId: string = '';
let queueId: string = '';
let retryPolicyId: string = '';

beforeAll(async () => {
  // Clean all tables before running tests to prevent collisions
  console.log('[Test Setup] Cleaning tables...');
  await prisma.deadLetterQueue.deleteMany();
  await prisma.jobLog.deleteMany();
  await prisma.jobExecution.deleteMany();
  await prisma.job.deleteMany();
  await prisma.scheduledJob.deleteMany();
  await prisma.queue.deleteMany();
  await prisma.project.deleteMany();
  await prisma.organizationMember.deleteMany();
  await prisma.organization.deleteMany();
  await prisma.user.deleteMany();
  await prisma.retryPolicy.deleteMany();
});

afterAll(async () => {
  // Close the server and disconnect Prisma client
  await prisma.$disconnect();
  server.close();
});

describe('1. Authentication and Project Management APIs', () => {
  it('should register a new user and return a JWT token', async () => {
    const res = await request(server)
      .post('/api/auth/register')
      .send({
        email: 'test@scheduler.local',
        password: 'password123',
        orgName: 'Test Organization',
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('token');
    expect(res.body.user.email).toBe('test@scheduler.local');
    token = res.body.token;
  });

  it('should authenticate user login and fetch profile info', async () => {
    const loginRes = await request(server)
      .post('/api/auth/login')
      .send({
        email: 'test@scheduler.local',
        password: 'password123',
      });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body).toHaveProperty('token');

    const profileRes = await request(server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(profileRes.status).toBe(200);
    expect(profileRes.body.email).toBe('test@scheduler.local');
    
    // Extract default project and retry policies created on registration
    projectId = profileRes.body.memberships[0].organization.projects[0].id;
  });
});

describe('2. Queue and Job Management APIs', () => {
  it('should retrieve existing retry policies and create a new queue', async () => {
    const policiesRes = await request(server)
      .get('/api/retry-policies')
      .set('Authorization', `Bearer ${token}`);

    expect(policiesRes.status).toBe(200);
    expect(policiesRes.body.length).toBeGreaterThan(0);
    retryPolicyId = policiesRes.body[0].id;

    // Create a new queue
    const queueRes = await request(server)
      .post(`/api/projects/${projectId}/queues`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'test-queue',
        priority: 5,
        concurrencyLimit: 2,
        retryPolicyId,
      });

    expect(queueRes.status).toBe(201);
    expect(queueRes.body.name).toBe('test-queue');
    queueId = queueRes.body.id;
  });

  it('should enqueue a job and retrieve its state', async () => {
    const jobRes = await request(server)
      .post(`/api/queues/${queueId}/jobs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'successJob',
        payload: { durationMs: 100 },
      });

    expect(jobRes.status).toBe(201);
    expect(jobRes.body.type).toBe('IMMEDIATE');
    expect(jobRes.body.job.status).toBe('QUEUED');

    const jobDetailsRes = await request(server)
      .get(`/api/jobs/${jobRes.body.job.id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(jobDetailsRes.status).toBe(200);
    expect(jobDetailsRes.body.name).toBe('successJob');
  });
});

describe('3. Concurrency and Atomic Job Claim Tests', () => {
  it('should atomically claim jobs and prevent duplicate assignments', async () => {
    const queueIdForConcurrency = queueId;

    // Create 3 jobs in the queue
    const jobs = await Promise.all([
      prisma.job.create({
        data: {
          queueId: queueIdForConcurrency,
          name: 'concurrencyJob1',
          payload: '{}',
          status: 'QUEUED',
          scheduledAt: new Date(),
        },
      }),
      prisma.job.create({
        data: {
          queueId: queueIdForConcurrency,
          name: 'concurrencyJob2',
          payload: '{}',
          status: 'QUEUED',
          scheduledAt: new Date(),
        },
      }),
      prisma.job.create({
        data: {
          queueId: queueIdForConcurrency,
          name: 'concurrencyJob3',
          payload: '{}',
          status: 'QUEUED',
          scheduledAt: new Date(),
        },
      }),
    ]);

    const workerId1 = 'worker-test-1';
    const workerId2 = 'worker-test-2';

    // Helper simulating atomic claim transaction inside worker.ts
    const claimJob = async (wId: string) => {
      const now = new Date();
      return prisma.$transaction(async (tx) => {
        const candidates = await tx.$queryRawUnsafe<any[]>(`
          SELECT j.id
          FROM "Job" j
          JOIN "Queue" q ON j."queueId" = q."id"
          WHERE j."status" = 'QUEUED'
            AND j."scheduledAt" <= ?
            AND q."isPaused" = 0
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

        const jId = candidates[0].id;
        return tx.job.update({
          where: { id: jId, status: 'QUEUED' },
          data: {
            status: 'CLAIMED',
            workerId: wId,
            claimedAt: now,
            runCount: { increment: 1 },
          },
        });
      });
    };

    // Run parallel claim requests simulating concurrent polling threads
    const results = await Promise.allSettled([
      claimJob(workerId1),
      claimJob(workerId2),
      claimJob(workerId1),
    ]);

    // Gather successfully claimed job IDs
    const claimedIds = results
      .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled' && r.value !== null)
      .map((r) => r.value.id);

    // Verify each successfully claimed job is unique
    const uniqueClaimedIds = Array.from(new Set(claimedIds));
    expect(claimedIds.length).toBe(uniqueClaimedIds.length);

    // Verify database statuses
    const updatedJobs = await prisma.job.findMany({
      where: { id: { in: jobs.map((j) => j.id) } },
    });

    const claimedCount = updatedJobs.filter((j) => j.status === 'CLAIMED').length;
    expect(claimedCount).toBe(claimedIds.length);
  });
});
