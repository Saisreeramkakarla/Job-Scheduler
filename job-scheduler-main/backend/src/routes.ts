import { Router } from 'express';
import { authenticate } from './middleware/auth';
import { register, login, getProfile } from './controllers/auth';
import { listProjects, createProject } from './controllers/project';
import { listQueues, createQueue, updateQueue, getQueueStats, listRetryPolicies } from './controllers/queue';
import {
  createJob,
  createBatch,
  getJobDetails,
  listJobs,
  retryJob,
  cancelJob,
  getJobLogs,
  listScheduledJobs,
  toggleScheduledJob,
} from './controllers/job';
import { listWorkers, getSystemMetrics } from './controllers/worker';

const router = Router();

// Public auth routes
router.post('/auth/register', register);
router.post('/auth/login', login);

// Authenticated profile
router.get('/auth/me', authenticate, getProfile);

// Project management
router.get('/projects', authenticate, listProjects);
router.post('/projects', authenticate, createProject);

// Queue management
router.get('/projects/:projectId/queues', authenticate, listQueues);
router.post('/projects/:projectId/queues', authenticate, createQueue);
router.patch('/queues/:id', authenticate, updateQueue);
router.get('/queues/:id/stats', authenticate, getQueueStats);
router.get('/retry-policies', authenticate, listRetryPolicies);

// Job submission & actions
router.post('/queues/:queueId/jobs', authenticate, createJob);
router.post('/batches', authenticate, createBatch);
router.get('/jobs', authenticate, listJobs);
router.get('/jobs/:id', authenticate, getJobDetails);
router.post('/jobs/:id/retry', authenticate, retryJob);
router.post('/jobs/:id/cancel', authenticate, cancelJob);
router.get('/jobs/:id/logs', authenticate, getJobLogs);

// Worker & metrics
router.get('/workers', authenticate, listWorkers);
router.get('/system/metrics', authenticate, getSystemMetrics);

// Scheduled jobs
router.get('/scheduled-jobs', authenticate, listScheduledJobs);
router.patch('/scheduled-jobs/:id', authenticate, toggleScheduledJob);

export default router;
