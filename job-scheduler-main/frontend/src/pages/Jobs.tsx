import React, { useState, useEffect } from 'react';
import { useAuth } from '../App';

interface Queue {
  id: string;
  name: string;
}

interface Job {
  id: string;
  name: string;
  queueId: string;
  queue: Queue;
  status: string;
  scheduledAt: string;
  finishedAt: string | null;
  runCount: number;
  maxRetries: number;
  workerId: string | null;
  parentJobId: string | null;
  errorMessage: string | null;
  payload: string;
}

interface Execution {
  id: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  attemptNumber: number;
  worker?: { name: string };
}

interface LogLine {
  id: string;
  message: string;
  level: string;
  timestamp: string;
}

const Jobs = () => {
  const { token, activeProject } = useAuth();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters State
  const [filterQueue, setFilterQueue] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Trigger Job Form State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [targetQueue, setTargetQueue] = useState('');
  const [jobName, setJobName] = useState('successJob');
  const [payloadText, setPayloadText] = useState('{\n  "durationMs": 1000\n}');
  const [delayMs, setDelayMs] = useState('');
  const [cronExpr, setCronExpr] = useState('');
  const [parentId, setParentId] = useState('');

  useEffect(() => {
    if (!token || !activeProject) return;

    fetchQueues();
    fetchJobs();
  }, [token, activeProject, filterQueue, filterStatus, searchQuery, page]);

  const fetchQueues = async () => {
    try {
      const res = await fetch(`/api/projects/${activeProject?.id}/queues`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setQueues(data);
      if (data.length > 0 && !targetQueue) setTargetQueue(data[0].id);
    } catch (err) {
      console.error('Error fetching queues:', err);
    }
  };

  const fetchJobs = async () => {
    try {
      let url = `/api/jobs?page=${page}&limit=10`;
      if (filterQueue) url += `&queueId=${filterQueue}`;
      if (filterStatus) url += `&status=${filterStatus}`;
      if (searchQuery) url += `&search=${encodeURIComponent(searchQuery)}`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setJobs(data.jobs);
      setTotalPages(data.pagination.totalPages);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching jobs:', err);
    }
  };

  const handleRowClick = async (job: Job) => {
    setSelectedJob(job);
    fetchJobDetails(job.id);
  };

  const fetchJobDetails = async (jobId: string) => {
    try {
      // Fetch details + executions
      const res = await fetch(`/api/jobs/${jobId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setExecutions(data.executions || []);

      // Fetch logs
      const logsRes = await fetch(`/api/jobs/${jobId}/logs`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const logsData = await logsRes.json();
      setLogs(logsData);
    } catch (err) {
      console.error('Error fetching job details:', err);
    }
  };

  const handleAction = async (action: 'retry' | 'cancel', jobId: string) => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        fetchJobs();
        if (selectedJob && selectedJob.id === jobId) {
          // Refresh details drawer
          const updatedJobRes = await fetch(`/api/jobs/${jobId}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          const updatedJob = await updatedJobRes.json();
          setSelectedJob(updatedJob);
          fetchJobDetails(jobId);
        }
      }
    } catch (err) {
      console.error(`Error triggering ${action} on job:`, err);
    }
  };

  const handleTriggerJob = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      let parsedPayload = {};
      try {
        parsedPayload = JSON.parse(payloadText);
      } catch (err) {
        alert('Invalid JSON in payload');
        return;
      }

      const body: any = {
        name: jobName,
        payload: parsedPayload,
      };

      if (delayMs) {
        const schedTime = new Date(Date.now() + parseInt(delayMs, 10));
        body.scheduledAt = schedTime.toISOString();
      }
      if (cronExpr) {
        body.cronExpression = cronExpr;
      }
      if (parentId) {
        body.parentJobId = parentId;
      }

      const res = await fetch(`/api/queues/${targetQueue}/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        setShowCreateModal(false);
        setDelayMs('');
        setCronExpr('');
        setParentId('');
        fetchJobs();
      } else {
        const data = await res.json();
        alert(`Error triggering job: ${data.error}`);
      }
    } catch (err) {
      console.error('Error triggering job:', err);
    }
  };

  const handleJobNameChange = (name: string) => {
    setJobName(name);
    if (name === 'successJob') {
      setPayloadText('{\n  "durationMs": 1000\n}');
    } else if (name === 'failJob') {
      setPayloadText('{\n  "durationMs": 1000,\n  "errorMsg": "Database socket timeout simulation"\n}');
    } else if (name === 'calcFibonacci') {
      setPayloadText('{\n  "n": 30\n}');
    } else if (name === 'webhookSimulator') {
      setPayloadText('{\n  "url": "https://api.mycompany.com/webhooks",\n  "shouldFail": false,\n  "durationMs": 800\n}');
    }
  };

  if (loading) {
    return <div style={{ padding: '32px', color: 'var(--text-secondary)' }}>Loading Jobs Explorer...</div>;
  }

  return (
    <div className="dashboard-content">
      {/* Filters Bar & Page Actions */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="filters-bar" style={{ border: 'none', padding: 0, margin: 0 }}>
          <input
            type="text"
            className="form-input"
            placeholder="Search payload/name..."
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
          />

          <select
            className="select-project"
            value={filterQueue}
            onChange={(e) => { setFilterQueue(e.target.value); setPage(1); }}
          >
            <option value="">All Queues</option>
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>

          <select
            className="select-project"
            value={filterStatus}
            onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }}
          >
            <option value="">All Statuses</option>
            <option value="QUEUED">Queued</option>
            <option value="SCHEDULED">Scheduled</option>
            <option value="CLAIMED">Claimed</option>
            <option value="RUNNING">Running</option>
            <option value="COMPLETED">Completed</option>
            <option value="FAILED">Failed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>

        <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
          🚀 Submit Custom Job
        </button>
      </div>

      {/* Jobs Explorer Panel */}
      <div className="panel">
        <div className="table-wrapper">
          <table className="premium-table">
            <thead>
              <tr>
                <th>Job Identifier</th>
                <th>Queue</th>
                <th>Trigger Time</th>
                <th>Attempts</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {jobs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-state">
                    <span className="empty-state-icon">🔎</span>
                    <span>No jobs found matching the active filters</span>
                  </td>
                </tr>
              ) : (
                jobs.map((j) => (
                  <tr key={j.id} style={{ cursor: 'pointer' }} onClick={() => handleRowClick(j)}>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <span style={{ fontWeight: 600 }}>{j.name}</span>
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{j.id}</span>
                      </div>
                    </td>
                    <td>{j.queue?.name}</td>
                    <td style={{ fontSize: '13px' }}>
                      {new Date(j.scheduledAt).toLocaleString()}
                    </td>
                    <td>
                      {j.runCount} / {j.maxRetries}
                    </td>
                    <td>
                      <span className={`status-badge ${j.status.toLowerCase()}`}>
                        {j.status}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {(j.status === 'QUEUED' || j.status === 'SCHEDULED') && (
                          <button
                            className="btn btn-secondary btn-small"
                            onClick={() => handleAction('cancel', j.id)}
                          >
                            Cancel
                          </button>
                        )}
                        {(j.status === 'FAILED' || j.status === 'CANCELLED') && (
                          <button
                            className="btn btn-primary btn-small"
                            onClick={() => handleAction('retry', j.id)}
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Row */}
        {totalPages > 1 && (
          <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', marginTop: '16px' }}>
            <button
              className="btn btn-secondary btn-small"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Prev
            </button>
            <span style={{ display: 'flex', alignItems: 'center', fontSize: '14px', color: 'var(--text-secondary)' }}>
              Page {page} of {totalPages}
            </span>
            <button
              className="btn btn-secondary btn-small"
              disabled={page === totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>

      {/* Job Details Sidebar Drawer */}
      {selectedJob && (
        <div className="drawer-overlay" onClick={() => setSelectedJob(null)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 600 }}>Job Details</h3>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{selectedJob.id}</span>
              </div>
              <button className="btn btn-secondary btn-small" onClick={() => setSelectedJob(null)}>
                ✕
              </button>
            </div>

            <div className="drawer-content">
              {/* Stat badges */}
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--border-color)', paddingBottom: '16px' }}>
                <div>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Status</span>
                  <span className={`status-badge ${selectedJob.status.toLowerCase()}`}>
                    {selectedJob.status}
                  </span>
                </div>
                <div>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Worker Assign</span>
                  <span style={{ fontSize: '14px', fontWeight: 500 }}>
                    {selectedJob.workerId ? `💻 ${selectedJob.workerId.substring(0, 15)}...` : 'Unassigned'}
                  </span>
                </div>
                <div>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Scheduled</span>
                  <span style={{ fontSize: '13px' }}>
                    {new Date(selectedJob.scheduledAt).toLocaleTimeString()}
                  </span>
                </div>
              </div>

              {/* Payload parameters */}
              <div>
                <span style={{ fontSize: '14px', fontWeight: 600, display: 'block', marginBottom: '8px' }}>Input Parameters (Payload)</span>
                <pre style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)', padding: '12px', borderRadius: '6px', fontSize: '12px', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                  {JSON.stringify(JSON.parse(selectedJob.payload), null, 2)}
                </pre>
              </div>

              {/* Executions Logs Viewer */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 600 }}>Console Log Output Stream</span>
                  <button className="btn btn-secondary btn-small" onClick={() => fetchJobDetails(selectedJob.id)}>
                    🔄 Refresh Logs
                  </button>
                </div>
                <div className="console-panel">
                  {logs.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '16px' }}>
                      (No log entries recorded for this job run)
                    </div>
                  ) : (
                    logs.map((l) => (
                      <div key={l.id} className={`console-line ${l.level}`}>
                        [{new Date(l.timestamp).toLocaleTimeString()}] [{l.level}] {l.message}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Execution Attempt History */}
              <div>
                <span style={{ fontSize: '14px', fontWeight: 600, display: 'block', marginBottom: '8px' }}>Attempt Execution History ({executions.length})</span>
                <div className="worker-list" style={{ maxHeight: '200px' }}>
                  {executions.length === 0 ? (
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)', textAlign: 'center', padding: '12px' }}>
                      No execution attempts recorded yet
                    </div>
                  ) : (
                    executions.map((e) => (
                      <div key={e.id} className="worker-item" style={{ padding: '10px 12px' }}>
                        <div>
                          <span style={{ fontWeight: 600, fontSize: '13px' }}>Attempt #{e.attemptNumber}</span>
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block' }}>
                            Started: {new Date(e.startedAt).toLocaleString()}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                            {e.durationMs ? `${e.durationMs}ms` : 'Running...'}
                          </span>
                          <span className={`status-badge ${e.status === 'SUCCESS' ? 'completed' : 'failed'}`}>
                            {e.status}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Trigger Custom Job Modal */}
      {showCreateModal && (
        <div className="modal-overlay">
          <div className="modal" style={{ width: '550px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 600 }}>Submit Custom Task</h3>
              <button className="btn btn-secondary btn-small" onClick={() => setShowCreateModal(false)}>
                ✕
              </button>
            </div>
            <div className="modal-content">
              <form onSubmit={handleTriggerJob}>
                <div className="form-group">
                  <label className="form-label">Queue Dispatch</label>
                  <select
                    className="form-input"
                    value={targetQueue}
                    onChange={(e) => setTargetQueue(e.target.value)}
                    required
                  >
                    {queues.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Job Type (Executor Name)</label>
                  <select
                    className="form-input"
                    value={jobName}
                    onChange={(e) => handleJobNameChange(e.target.value)}
                    required
                  >
                    <option value="successJob">Simulate Success Job (successJob)</option>
                    <option value="failJob">Simulate Volatile Failure Job (failJob)</option>
                    <option value="calcFibonacci">Compute Fibonacci Numbers (calcFibonacci)</option>
                    <option value="webhookSimulator">HTTP Webhook Simulator (webhookSimulator)</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Input Parameters (JSON payload)</label>
                  <textarea
                    className="form-input"
                    rows={4}
                    style={{ fontFamily: 'var(--font-mono)', fontSize: '13px' }}
                    value={payloadText}
                    onChange={(e) => setPayloadText(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                  <div className="form-group">
                    <label className="form-label">Delay (ms) - Optional</label>
                    <input
                      type="number"
                      className="form-input"
                      placeholder="e.g. 5000 for 5s delay"
                      value={delayMs}
                      onChange={(e) => setDelayMs(e.target.value)}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Cron Expression - Optional</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. */10 * * * * *"
                      value={cronExpr}
                      onChange={(e) => setCronExpr(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Parent Job ID Dependency - Optional</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Enter UUID of predecessor job"
                    value={parentId}
                    onChange={(e) => setParentId(e.target.value)}
                  />
                </div>

                <div className="modal-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Submit to Queue
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Jobs;
