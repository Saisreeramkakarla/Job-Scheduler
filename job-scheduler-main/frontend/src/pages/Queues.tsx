import React, { useState, useEffect } from 'react';
import { useAuth } from '../App';

interface RetryPolicy {
  id: string;
  name: string;
  type: string;
  delayMs: number;
  maxRetries: number;
}

interface Queue {
  id: string;
  name: string;
  priority: number;
  concurrencyLimit: number;
  isPaused: boolean;
  retryPolicyId: string;
  retryPolicy: RetryPolicy;
}

interface QueueStats {
  counts: {
    QUEUED: number;
    CLAIMED: number;
    RUNNING: number;
    COMPLETED: number;
    FAILED: number;
    CANCELLED: number;
  };
  activeJobs: number;
  concurrencyLimit: number;
  avgDurationMs: number;
  dlqCount: number;
}

const Queues = () => {
  const { token, activeProject } = useAuth();
  const [queues, setQueues] = useState<Queue[]>([]);
  const [policies, setPolicies] = useState<RetryPolicy[]>([]);
  const [statsMap, setStatsMap] = useState<Record<string, QueueStats>>({});
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [loading, setLoading] = useState(true);

  // New Queue Form State
  const [newName, setNewName] = useState('');
  const [newPriority, setNewPriority] = useState(1);
  const [newConcurrency, setNewConcurrency] = useState(5);
  const [newPolicyId, setNewPolicyId] = useState('');

  useEffect(() => {
    if (!token || !activeProject) return;

    fetchQueues();
    fetchPolicies();
  }, [token, activeProject]);

  const fetchQueues = async () => {
    try {
      const res = await fetch(`/api/projects/${activeProject?.id}/queues`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setQueues(data);

      // Fetch stats for each queue
      data.forEach((q: Queue) => fetchQueueStats(q.id));
      setLoading(false);
    } catch (err) {
      console.error('Error fetching queues:', err);
    }
  };

  const fetchPolicies = async () => {
    try {
      const res = await fetch('/api/retry-policies', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setPolicies(data);
      if (data.length > 0) setNewPolicyId(data[0].id);
    } catch (err) {
      console.error('Error fetching policies:', err);
    }
  };

  const fetchQueueStats = async (queueId: string) => {
    try {
      const res = await fetch(`/api/queues/${queueId}/stats`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setStatsMap((prev) => ({ ...prev, [queueId]: data }));
    } catch (err) {
      console.error(`Error fetching stats for queue ${queueId}:`, err);
    }
  };

  const handlePauseToggle = async (queueId: string, currentPaused: boolean) => {
    try {
      const res = await fetch(`/api/queues/${queueId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isPaused: !currentPaused }),
      });
      if (res.ok) {
        setQueues((prev) =>
          prev.map((q) => (q.id === queueId ? { ...q, isPaused: !currentPaused } : q))
        );
      }
    } catch (err) {
      console.error('Error toggling pause state:', err);
    }
  };

  const handleCreateQueue = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`/api/projects/${activeProject?.id}/queues`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: newName,
          priority: newPriority,
          concurrencyLimit: newConcurrency,
          retryPolicyId: newPolicyId,
        }),
      });

      if (res.ok) {
        setShowCreateModal(false);
        setNewName('');
        setNewPriority(1);
        setNewConcurrency(5);
        fetchQueues();
      }
    } catch (err) {
      console.error('Error creating queue:', err);
    }
  };

  if (loading) {
    return <div style={{ padding: '32px', color: 'var(--text-secondary)' }}>Loading Queues...</div>;
  }

  return (
    <div className="dashboard-content">
      {/* Page Controls */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}>
        <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
          ➕ Add Queue Channel
        </button>
      </div>

      {/* Queues Table Panel */}
      <div className="panel">
        <div className="table-wrapper">
          <table className="premium-table">
            <thead>
              <tr>
                <th>Queue Name</th>
                <th>Priority</th>
                <th>Concurrency Load</th>
                <th>Retry Policy</th>
                <th>Active Backlog</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {queues.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-state">
                    <span className="empty-state-icon">📭</span>
                    <span>No queues configured in this project</span>
                  </td>
                </tr>
              ) : (
                queues.map((q) => {
                  const stats = statsMap[q.id];
                  const activeRunning = stats ? stats.counts.CLAIMED + stats.counts.RUNNING : 0;
                  const queuedBacklog = stats ? stats.counts.QUEUED : 0;
                  const dlqCount = stats ? stats.dlqCount : 0;

                  return (
                    <tr key={q.id}>
                      <td style={{ fontWeight: 600 }}>{q.name}</td>
                      <td>
                        <span style={{ fontSize: '13px', background: 'rgba(255,255,255,0.03)', padding: '4px 8px', borderRadius: '4px' }}>
                          P{q.priority}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <span style={{ fontSize: '12px' }}>
                            {activeRunning} / {q.concurrencyLimit} Running
                          </span>
                          <div style={{ width: '120px', height: '4px', background: 'rgba(255,255,255,0.06)', borderRadius: '2px', overflow: 'hidden' }}>
                            <div
                              style={{
                                width: `${Math.min(100, (activeRunning / q.concurrencyLimit) * 100)}%`,
                                height: '100%',
                                background: 'var(--color-primary)',
                              }}
                            ></div>
                          </div>
                        </div>
                      </td>
                      <td style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                        {q.retryPolicy?.name}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '12px', fontSize: '13px' }}>
                          <span>⏳ {queuedBacklog} queued</span>
                          {dlqCount > 0 && <span style={{ color: 'var(--color-danger)', fontWeight: 600 }}>💀 {dlqCount} DLQ</span>}
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${q.isPaused ? 'offline' : 'active'}`}>
                          {q.isPaused ? 'Paused' : 'Polling'}
                        </span>
                      </td>
                      <td>
                        <label className="switch-control">
                          <input
                            type="checkbox"
                            checked={!q.isPaused}
                            onChange={() => handlePauseToggle(q.id, q.isPaused)}
                          />
                          <span className="switch-slider"></span>
                        </label>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Queue Modal */}
      {showCreateModal && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 600 }}>Create Queue Channel</h3>
              <button className="btn btn-secondary btn-small" onClick={() => setShowCreateModal(false)}>
                ✕
              </button>
            </div>
            <div className="modal-content">
              <form onSubmit={handleCreateQueue}>
                <div className="form-group">
                  <label className="form-label">Queue Name</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. image-processing"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Priority (1 = Low, 100 = High)</label>
                  <input
                    type="number"
                    className="form-input"
                    min="1"
                    max="100"
                    value={newPriority}
                    onChange={(e) => setNewPriority(parseInt(e.target.value))}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Concurrency Limit (Max Concurrent Workers)</label>
                  <input
                    type="number"
                    className="form-input"
                    min="1"
                    max="500"
                    value={newConcurrency}
                    onChange={(e) => setNewConcurrency(parseInt(e.target.value))}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Retry Backoff Policy</label>
                  <select
                    className="form-input"
                    value={newPolicyId}
                    onChange={(e) => setNewPolicyId(e.target.value)}
                    required
                  >
                    {policies.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.type})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="modal-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Create Channel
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

export default Queues;
