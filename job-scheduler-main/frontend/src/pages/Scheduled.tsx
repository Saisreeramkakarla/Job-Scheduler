import { useState, useEffect } from 'react';
import { useAuth } from '../App';

interface Queue {
  id: string;
  name: string;
}

interface ScheduledJob {
  id: string;
  name: string;
  queueId: string;
  queue: Queue;
  cronExpression: string;
  nextRunAt: string;
  isActive: boolean;
  payload: string;
}

const Scheduled = () => {
  const { token, activeProject } = useAuth();
  const [scheduledJobs, setScheduledJobs] = useState<ScheduledJob[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token || !activeProject) return;

    fetchScheduledJobs();
  }, [token, activeProject]);

  const fetchScheduledJobs = async () => {
    try {
      const res = await fetch(`/api/scheduled-jobs?projectId=${activeProject?.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setScheduledJobs(data);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching scheduled jobs:', err);
    }
  };

  const handleActiveToggle = async (id: string, currentActive: boolean) => {
    try {
      const res = await fetch(`/api/scheduled-jobs/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isActive: !currentActive }),
      });
      if (res.ok) {
        setScheduledJobs((prev) =>
          prev.map((sj) => (sj.id === id ? { ...sj, isActive: !currentActive } : sj))
        );
      }
    } catch (err) {
      console.error('Error toggling cron active state:', err);
    }
  };

  if (loading) {
    return <div style={{ padding: '32px', color: 'var(--text-secondary)' }}>Loading Scheduled Rules...</div>;
  }

  return (
    <div className="dashboard-content">
      {/* Overview explanation alert */}
      <div className="panel" style={{ background: 'var(--color-primary-glow)', border: '1px solid rgba(99, 102, 241, 0.2)', padding: '16px 20px', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          <span style={{ fontSize: '20px' }}>🔁</span>
          <div>
            <h4 style={{ fontWeight: 600, fontSize: '14px', color: '#ffffff' }}>Recurring Cron Scheduling</h4>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Recurring rules automatically enqueue execution instances into your job queues based on standard cron schedules.
            </p>
          </div>
        </div>
      </div>

      {/* Rules list Panel */}
      <div className="panel">
        <div className="table-wrapper">
          <table className="premium-table">
            <thead>
              <tr>
                <th>Job Pattern Name</th>
                <th>Queue Channel</th>
                <th>Cron Schedule</th>
                <th>Parameters (Payload)</th>
                <th>Next Scheduled Run</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {scheduledJobs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-state">
                    <span className="empty-state-icon">⏰</span>
                    <span>No recurring cron rules configured in this project. Submit a custom job with a cron expression to create one.</span>
                  </td>
                </tr>
              ) : (
                scheduledJobs.map((sj) => (
                  <tr key={sj.id}>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <span style={{ fontWeight: 600 }}>{sj.name}</span>
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>ID: {sj.id}</span>
                      </div>
                    </td>
                    <td>{sj.queue?.name}</td>
                    <td>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', background: 'rgba(255, 255, 255, 0.03)', padding: '4px 8px', borderRadius: '4px' }}>
                        {sj.cronExpression}
                      </span>
                    </td>
                    <td>
                      <pre style={{ margin: 0, padding: '4px 6px', background: 'rgba(0,0,0,0.2)', borderRadius: '4px', fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {sj.payload}
                      </pre>
                    </td>
                    <td style={{ fontSize: '13px' }}>
                      {sj.isActive ? new Date(sj.nextRunAt).toLocaleString() : '—'}
                    </td>
                    <td>
                      <span className={`badge ${sj.isActive ? 'active' : 'offline'}`}>
                        {sj.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <label className="switch-control">
                        <input
                          type="checkbox"
                          checked={sj.isActive}
                          onChange={() => handleActiveToggle(sj.id, sj.isActive)}
                        />
                        <span className="switch-slider"></span>
                      </label>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default Scheduled;
