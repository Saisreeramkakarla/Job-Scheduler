import { useState, useEffect } from 'react';
import { useAuth } from '../App';

interface JobCounts {
  total: number;
  completed: number;
  failed: number;
  queued: number;
  running: number;
  dlq: number;
}

interface WorkerStats {
  id: string;
  name: string;
  status: string;
  concurrencyLimit: number;
  lastHeartbeatAt: string;
  activeJobsCount: number;
}

interface SystemMetrics {
  jobCounts: JobCounts;
  workerCounts: { active: number };
  avgExecutionDurationMs: number;
  throughputLast24h: number;
}

const Dashboard = () => {
  const { token, activeProject } = useAuth();
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [workers, setWorkers] = useState<WorkerStats[]>([]);
  const [loading, setLoading] = useState(true);

  // Simulated throughput history points for custom SVG line graph
  const [throughputHistory, setThroughputHistory] = useState<number[]>([12, 19, 15, 25, 32, 28, 38]);

  useEffect(() => {
    if (!token) return;

    fetchData();
    const interval = setInterval(fetchData, 3000); // Poll every 3 seconds

    return () => clearInterval(interval);
  }, [token, activeProject]);

  const fetchData = async () => {
    try {
      // 1. Fetch system metrics
      const metricsRes = await fetch('/api/system/metrics', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const metricsData = await metricsRes.json();
      setMetrics(metricsData);

      // 2. Fetch workers
      const workersRes = await fetch('/api/workers', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const workersData = await workersRes.json();
      setWorkers(workersData);

      // Dynamically push the latest completed count to graph for a live feeling
      if (metricsData) {
        setThroughputHistory(prev => {
          const next = [...prev.slice(1), Math.max(10, Math.floor(metricsData.jobCounts.completed / 10))];
          return next;
        });
      }

      setLoading(false);
    } catch (err) {
      console.error('Error fetching dashboard metrics:', err);
    }
  };

  if (loading || !metrics) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh', color: 'var(--text-secondary)' }}>
        <div style={{ textAlign: 'center' }}>
          <p style={{ fontSize: '20px', fontWeight: 500 }}>Connecting to Cluster...</p>
          <p style={{ fontSize: '14px', opacity: 0.5, marginTop: '8px' }}>Polling worker metrics...</p>
        </div>
      </div>
    );
  }

  // Calculate helper values for SVG Chart
  const chartWidth = 500;
  const chartHeight = 150;
  const maxVal = Math.max(...throughputHistory, 40);
  const points = throughputHistory
    .map((val, idx) => {
      const x = (idx / (throughputHistory.length - 1)) * chartWidth;
      const y = chartHeight - (val / maxVal) * (chartHeight - 20) - 10;
      return `${x},${y}`;
    })
    .join(' ');

  const areaPoints = `${points} ${chartWidth},${chartHeight} 0,${chartHeight}`;

  return (
    <div className="dashboard-content">
      {/* 1. Summary Cards */}
      <div className="metrics-grid">
        <div className="metric-card primary">
          <span className="metric-label">Active Workers</span>
          <div className="metric-row">
            <span className="metric-value">{metrics.workerCounts.active}</span>
            <span className="metric-icon">💻</span>
          </div>
        </div>

        <div className="metric-card info">
          <span className="metric-label">Queued Backlog</span>
          <div className="metric-row">
            <span className="metric-value">{metrics.jobCounts.queued}</span>
            <span className="metric-icon">⏳</span>
          </div>
        </div>

        <div className="metric-card success">
          <span className="metric-label">Completed Jobs</span>
          <div className="metric-row">
            <span className="metric-value">{metrics.jobCounts.completed}</span>
            <span className="metric-icon">✅</span>
          </div>
        </div>

        <div className="metric-card danger">
          <span className="metric-label">Failed in DLQ</span>
          <div className="metric-row">
            <span className="metric-value">{metrics.jobCounts.dlq}</span>
            <span className="metric-icon">💀</span>
          </div>
        </div>

        <div className="metric-card warning">
          <span className="metric-label">Avg Execution Duration</span>
          <div className="metric-row">
            <span className="metric-value">{(metrics.avgExecutionDurationMs / 1000).toFixed(2)}s</span>
            <span className="metric-icon">⏱️</span>
          </div>
        </div>
      </div>

      {/* 2. Detail Panels */}
      <div className="detail-grid">
        {/* Left Side: Throughput Graph */}
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Throughput Capacity (Completed / Tick)</h3>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Live updates: 3s</span>
          </div>

          <div className="chart-container">
            <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="custom-chart" preserveAspectRatio="none">
              <defs>
                <linearGradient id="chart-gradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.4" />
                  <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines */}
              <line x1="0" y1={chartHeight * 0.25} x2={chartWidth} y2={chartHeight * 0.25} className="grid-line" />
              <line x1="0" y1={chartHeight * 0.5} x2={chartWidth} y2={chartHeight * 0.5} className="grid-line" />
              <line x1="0" y1={chartHeight * 0.75} x2={chartWidth} y2={chartHeight * 0.75} className="grid-line" />

              {/* Area path */}
              <polygon points={areaPoints} fill="url(#chart-gradient)" />

              {/* Line path */}
              <polyline points={points} fill="none" className="chart-line" />

              {/* Data dots */}
              {throughputHistory.map((val, idx) => {
                const x = (idx / (throughputHistory.length - 1)) * chartWidth;
                const y = chartHeight - (val / maxVal) * (chartHeight - 20) - 10;
                return (
                  <circle
                    key={idx}
                    cx={x}
                    cy={y}
                    r="4"
                    fill="#ffffff"
                    stroke="var(--color-primary)"
                    strokeWidth="2"
                    style={{ cursor: 'pointer' }}
                  />
                );
              })}
            </svg>
          </div>
        </div>

        {/* Right Side: Workers Registry */}
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Worker Node Clusters ({workers.length})</h3>
          </div>

          <div className="worker-list">
            {workers.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon">🔌</span>
                <span style={{ fontSize: '14px' }}>No worker nodes connected</span>
              </div>
            ) : (
              workers.map((w) => {
                const isOnline = new Date(w.lastHeartbeatAt).getTime() > Date.now() - 15000;
                const loadPercent = Math.min(100, Math.floor((w.activeJobsCount / w.concurrencyLimit) * 100));

                return (
                  <div key={w.id} className="worker-item">
                    <div className="worker-identity">
                      <span className="worker-name-tag">{w.name}</span>
                      <span className="worker-detail-text">
                        Heartbeat: {new Date(w.lastHeartbeatAt).toLocaleTimeString()}
                      </span>
                    </div>

                    <div className="worker-stats">
                      {/* Load Indicator */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-end' }}>
                        <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                          Load: {w.activeJobsCount} / {w.concurrencyLimit}
                        </span>
                        <div style={{ width: '60px', height: '4px', background: 'rgba(255,255,255,0.06)', borderRadius: '2px', overflow: 'hidden' }}>
                          <div style={{ width: `${loadPercent}%`, height: '100%', background: loadPercent > 80 ? 'var(--color-danger)' : 'var(--color-primary)', borderRadius: '2px' }}></div>
                        </div>
                      </div>

                      {/* Status Badge */}
                      <span className={`badge ${isOnline ? 'active' : 'offline'}`}>
                        {isOnline ? 'Active' : 'Offline'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
