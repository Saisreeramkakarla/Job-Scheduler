import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding database...');

  // 1. Create Default Retry Policies
  console.log('Creating retry policies...');
  const policies = [
    {
      name: 'Fixed Delay (3 retries, 2s delay)',
      type: 'FIXED',
      delayMs: 2000,
      maxRetries: 3,
      backoffFactor: 1.0,
    },
    {
      name: 'Linear Backoff (3 retries, 1s step)',
      type: 'LINEAR',
      delayMs: 1000,
      maxRetries: 3,
      backoffFactor: 1.0,
    },
    {
      name: 'Exponential Backoff (5 retries, 1s base)',
      type: 'EXPONENTIAL',
      delayMs: 1000,
      maxRetries: 5,
      backoffFactor: 2.0,
    },
  ];

  const dbPolicies = [];
  for (const policy of policies) {
    const existing = await prisma.retryPolicy.findFirst({
      where: { name: policy.name },
    });
    if (!existing) {
      const created = await prisma.retryPolicy.create({ data: policy });
      dbPolicies.push(created);
    } else {
      dbPolicies.push(existing);
    }
  }

  const fixedPolicy = dbPolicies[0];
  const linearPolicy = dbPolicies[1];
  const exponentialPolicy = dbPolicies[2];

  // 2. Create Default Admin User
  console.log('Creating admin user...');
  const email = 'admin@scheduler.local';
  const existingUser = await prisma.user.findUnique({ where: { email } });
  let user = existingUser;
  if (!existingUser) {
    const passwordHash = await bcrypt.hash('admin123', 10);
    user = await prisma.user.create({
      data: {
        email,
        passwordHash,
      },
    });
  }

  // 3. Create Default Organization
  console.log('Creating organization...');
  const orgName = 'Acme Corp';
  let org = await prisma.organization.findFirst({ where: { name: orgName } });
  if (!org) {
    org = await prisma.organization.create({
      data: {
        name: orgName,
      },
    });
  }

  // 4. Map User to Org
  const existingMember = await prisma.organizationMember.findFirst({
    where: { organizationId: org.id, userId: user!.id },
  });
  if (!existingMember) {
    await prisma.organizationMember.create({
      data: {
        organizationId: org.id,
        userId: user!.id,
        role: 'ADMIN',
      },
    });
  }

  // 5. Create Default Project
  console.log('Creating project...');
  const projectName = 'Main Scheduler Project';
  let project = await prisma.project.findFirst({
    where: { name: projectName, organizationId: org.id },
  });
  if (!project) {
    project = await prisma.project.create({
      data: {
        name: projectName,
        organizationId: org.id,
      },
    });
  }

  // 6. Create Default Queues
  console.log('Creating queues...');
  const queues = [
    {
      name: 'default',
      priority: 1,
      concurrencyLimit: 5,
      projectId: project.id,
      retryPolicyId: fixedPolicy.id,
    },
    {
      name: 'high-priority',
      priority: 10,
      concurrencyLimit: 2,
      projectId: project.id,
      retryPolicyId: exponentialPolicy.id,
    },
    {
      name: 'background-tasks',
      priority: 2,
      concurrencyLimit: 10,
      projectId: project.id,
      retryPolicyId: linearPolicy.id,
    },
  ];

  for (const queue of queues) {
    const existing = await prisma.queue.findFirst({
      where: { name: queue.name, projectId: project.id },
    });
    if (!existing) {
      await prisma.queue.create({ data: queue });
    }
  }

  console.log('Database seeded successfully!');
  console.log(`Admin User: ${email}`);
  console.log('Password: admin123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
