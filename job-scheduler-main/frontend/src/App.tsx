import React, { useState, useEffect, createContext, useContext } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Queues from './pages/Queues';
import Jobs from './pages/Jobs';
import Scheduled from './pages/Scheduled';

// Global Auth & Project Context
interface Project {
  id: string;
  name: string;
}

interface User {
  id: string;
  email: string;
}

interface AuthContextType {
  token: string | null;
  user: User | null;
  activeProject: Project | null;
  projects: Project[];
  setProjects: (projects: Project[]) => void;
  setActiveProject: (project: Project | null) => void;
  login: (token: string, user: User, org: any) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
};

const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [token, setToken] = useState<string | null>(localStorage.getItem('jwt_token'));
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);

  useEffect(() => {
    if (token) {
      localStorage.setItem('jwt_token', token);
      fetchProfile();
    } else {
      localStorage.removeItem('jwt_token');
      setUser(null);
      setProjects([]);
      setActiveProject(null);
    }
  }, [token]);

  const fetchProfile = async () => {
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        logout();
        return;
      }
      const data = await res.json();
      setUser({ id: data.id, email: data.email });
      
      const userProjects: Project[] = [];
      data.memberships.forEach((m: any) => {
        m.organization.projects.forEach((p: any) => {
          userProjects.push({ id: p.id, name: p.name });
        });
      });
      setProjects(userProjects);
      if (userProjects.length > 0) {
        // Try to keep previous selected project if still valid
        const savedProjId = localStorage.getItem('active_project_id');
        const found = userProjects.find(p => p.id === savedProjId);
        setActiveProject(found || userProjects[0]);
      }
    } catch (err) {
      console.error('Failed to fetch user profile:', err);
    }
  };

  const login = (newToken: string, newUser: User, org: any) => {
    setToken(newToken);
    setUser(newUser);
    if (org && org.projects && org.projects.length > 0) {
      const projs = org.projects.map((p: any) => ({ id: p.id, name: p.name }));
      setProjects(projs);
      setActiveProject(projs[0]);
    }
  };

  const logout = () => {
    setToken(null);
    localStorage.removeItem('jwt_token');
    localStorage.removeItem('active_project_id');
  };

  const handleSetActiveProject = (project: Project | null) => {
    setActiveProject(project);
    if (project) {
      localStorage.setItem('active_project_id', project.id);
    } else {
      localStorage.removeItem('active_project_id');
    }
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        activeProject,
        projects,
        setProjects,
        setActiveProject: handleSetActiveProject,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

// Sidebar Layout Wrapper
const Layout = () => {
  const { user, logout, projects, activeProject, setActiveProject } = useAuth();
  const location = useLocation();

  const handleProjectChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selected = projects.find((p) => p.id === e.target.value);
    setActiveProject(selected || null);
  };

  return (
    <div className="app-container">
      {/* Sidebar Navigation */}
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-logo">⏱️</span>
          <span className="brand-name">JOB SCHEDULER</span>
        </div>

        <nav>
          <ul className="nav-links">
            <li>
              <Link to="/" className={`nav-item ${location.pathname === '/' ? 'active' : ''}`}>
                📊 &nbsp; System Metrics
              </Link>
            </li>
            <li>
              <Link to="/queues" className={`nav-item ${location.pathname === '/queues' ? 'active' : ''}`}>
                ⚙️ &nbsp; Queue Manager
              </Link>
            </li>
            <li>
              <Link to="/jobs" className={`nav-item ${location.pathname === '/jobs' ? 'active' : ''}`}>
                🔍 &nbsp; Job Explorer
              </Link>
            </li>
            <li>
              <Link to="/scheduled" className={`nav-item ${location.pathname === '/scheduled' ? 'active' : ''}`}>
                🔁 &nbsp; Recurring Rules
              </Link>
            </li>
          </ul>
        </nav>

        <div className="sidebar-spacer"></div>

        {user && (
          <div className="user-profile-section">
            <div className="user-info">
              <span className="user-email">{user.email}</span>
              <span className="user-role">Administrator</span>
            </div>
            <button className="btn-logout" onClick={logout}>
              🚪 Logout
            </button>
          </div>
        )}
      </aside>

      {/* Main content body */}
      <div className="main-window">
        <header className="top-bar">
          <h1 className="page-title">
            {location.pathname === '/' && 'Metrics Dashboard'}
            {location.pathname === '/queues' && 'Queue Configuration'}
            {location.pathname === '/jobs' && 'Job Explorer & Log Stream'}
            {location.pathname === '/scheduled' && 'Cron Scheduled Triggers'}
          </h1>

          <div className="header-actions">
            {projects.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Project:</span>
                <select
                  className="select-project"
                  value={activeProject?.id || ''}
                  onChange={handleProjectChange}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </header>

        <main style={{ flexGrow: 1 }}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/queues" element={<Queues />} />
            <Route path="/jobs" element={<Jobs />} />
            <Route path="/scheduled" element={<Scheduled />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </main>
      </div>
    </div>
  );
};

const PrivateRoute = ({ children }: { children: React.ReactNode }) => {
  const { token } = useAuth();
  return token ? <>{children}</> : <Navigate to="/login" />;
};

const App = () => {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/*"
            element={
              <PrivateRoute>
                <Layout />
              </PrivateRoute>
            }
          />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
};

export default App;
