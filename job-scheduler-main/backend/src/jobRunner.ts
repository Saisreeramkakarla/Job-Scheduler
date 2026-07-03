import prisma from './db';

// Simulated job functions
export async function executeJob(
  jobId: string,
  executionId: string,
  name: string,
  payloadStr: string,
  log: (msg: string, level?: 'INFO' | 'WARN' | 'ERROR') => Promise<void>
): Promise<void> {
  const payload = JSON.parse(payloadStr);
  await log(`Starting job execution for: ${name}`, 'INFO');
  await log(`Payload: ${JSON.stringify(payload)}`, 'INFO');

  // Simulate work duration
  const delay = payload.durationMs || Math.floor(Math.random() * 1500) + 500;

  switch (name) {
    case 'successJob':
      await log(`Simulating a successful worker run for ${delay}ms...`, 'INFO');
      await sleep(delay);
      await log(`Task processing complete. Resource handles released.`, 'INFO');
      break;

    case 'failJob':
      await log(`Starting volatile simulation...`, 'INFO');
      await sleep(delay / 2);
      await log(`Resource allocation warning: check memory constraints`, 'WARN');
      await sleep(delay / 2);
      await log(`Connection reset by peer. Thread aborted.`, 'ERROR');
      throw new Error(payload.errorMsg || 'Simulated execution error occurred.');

    case 'calcFibonacci':
      const n = payload.n || 25;
      await log(`Calculating Fibonacci sequence for n=${n}...`, 'INFO');
      const start = Date.now();
      const fibResult = fibonacci(n);
      const duration = Date.now() - start;
      await log(`Fibonacci result: ${fibResult} (calculated in ${duration}ms)`, 'INFO');
      break;

    case 'webhookSimulator':
      const url = payload.url || 'https://api.acme.com/v1/webhooks/receiver';
      await log(`Dispatching HTTP POST event trigger to: ${url}`, 'INFO');
      await sleep(delay);
      if (payload.shouldFail) {
        await log(`POST request failed. Remote server responded with 503 Service Unavailable`, 'ERROR');
        throw new Error(`Webhook dispatch failed: HTTP status 503`);
      } else {
        await log(`POST request successful. HTTP status 200 OK. Response payload: {"status":"accepted"}`, 'INFO');
      }
      break;

    default:
      await log(`Unknown job type "${name}". Running default stub...`, 'WARN');
      await sleep(delay);
      await log(`Stub execution completed.`, 'INFO');
      break;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fibonacci(n: number): number {
  if (n <= 1) return n;
  let a = 0, b = 1, temp;
  for (let i = 2; i <= n; i++) {
    temp = a + b;
    a = b;
    b = temp;
  }
  return b;
}
