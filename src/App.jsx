// src/App.jsx
// Root application — manages auth state, delegates layout to AppShell
// and routing to AppRoutes (via AppShell → AppRoutes).
import React, { useState, useEffect, useRef } from 'react';
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
} from 'react-router-dom';

import LoginPage from './components/LoginPage.jsx';
import ForgotPassword from './components/ForgotPassword.jsx';
import NotFound from './components/NotFound.jsx';
import AppShell from './layout/AppShell.jsx';
import RmsAccessBoundary from './components/RmsAccessBoundary.jsx';

import { Toaster } from './components/ui/sonner.jsx';
import { getDashboardPath } from './config/routes.js';
import { useGlobalTableResizer } from './hooks/useGlobalTableResizer.js';
import { useActivityTracker } from './hooks/useActivityTracker.js';
import { exchangeRmsLaunch } from './services/LoginPageService.js';
import { getErrorMessage } from './utils/apiResponse.js';

const RIS_PORTAL_URL = import.meta.env.VITE_RIS_PORTAL_URL || 'http://16.112.94.107:3005/';
const RIS_PORTAL_ORIGIN = new URL(RIS_PORTAL_URL).origin;

/** Clear stale auth data if there is no token (session expired / first load). */
function getInitialAuthState() {
  const flagged = localStorage.getItem('isAuthenticated') === 'true';
  const hasToken = !!localStorage.getItem('token');
  if (flagged && !hasToken) {
    localStorage.removeItem('isAuthenticated');
    localStorage.removeItem('userRole');
    localStorage.removeItem('userName');
    localStorage.removeItem('userId');
    return { isAuthenticated: false, userRole: '' };
  }
  return {
    isAuthenticated: flagged,
    userRole: localStorage.getItem('userRole') || '',
  };
}

function AppContent() {
  useGlobalTableResizer();
  const initial = getInitialAuthState();
  const [userRole, setUserRole] = useState(initial.userRole);
  const [isAuthenticated, setIsAuthenticated] = useState(initial.isAuthenticated);
  const exchangedCodeRef = useRef(null);
  const [launchCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('rmsLaunch'));
  const [launchPending, setLaunchPending] = useState(Boolean(launchCode));
  const [launchError, setLaunchError] = useState('');
  const [ssoSelection, setSsoSelection] = useState(() => {
    try {
      const saved = sessionStorage.getItem('rms.ssoSelection');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (ssoSelection) sessionStorage.setItem('rms.ssoSelection', JSON.stringify(ssoSelection));
      else sessionStorage.removeItem('rms.ssoSelection');
    } catch { /* ignore */ }
  }, [ssoSelection]);
  const [awaitingRoleSelection, setAwaitingRoleSelection] = useState(false);
  const launchStarted = React.useRef(false);
  const navigate = useNavigate();
  const location = useLocation();

  useActivityTracker(isAuthenticated);

  useEffect(() => {
    if (!launchCode || launchStarted.current) return;
    launchStarted.current = true;
    if (!launchCode || exchangedCodeRef.current === launchCode) return;
    exchangedCodeRef.current = launchCode;
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);

    void exchangeRmsLaunch(launchCode).then((response) => {
      const user = response?.result;
      if (!response?.success || !user?.token) {
        throw new Error(response?.message || 'RMS sign-in could not be completed.');
      }

      const availableRoles = Array.isArray(user.availableRoles) && user.availableRoles.length > 0
        ? user.availableRoles
        : (user.roleName ? [{ roleId: user.roleId, roleName: user.roleName }] : []);
      const roles = availableRoles
        .filter((option) => option?.roleName)
        .map((option) => {
          const roleName = option.roleName.toString().trim();
          const role = roleName.toLowerCase().replace(/\s+/g, '-');
          return {
            key: option.roleId != null ? option.roleId.toString() : role,
            roleId: option.roleId,
            roleName,
            role,
          };
        })
        .filter((option) => getDashboardPath(option.role) !== '/login');
      if (roles.length === 0) throw new Error('No RMS dashboard role is assigned to this RIS account.');

      setSsoSelection({ user, roles });
      setLaunchPending(false);
    }).catch((failure) => {
      localStorage.removeItem('token');
      localStorage.removeItem('isAuthenticated');
      localStorage.removeItem('userRole');
      setUserRole('');
      setIsAuthenticated(false);
      try {
      sessionStorage.setItem('rms.ssoLastSelection', JSON.stringify(ssoSelection));
    } catch { /* ignore */ }
    setSsoSelection(null);
      setLaunchError(getErrorMessage(failure, 'RMS sign-in could not be completed.'));
      setLaunchPending(false);
      navigate('/login', { replace: true });
    });
  }, [launchCode, navigate]);

  useEffect(() => {
    if (!awaitingRoleSelection) return undefined;

    const handleReauthFailure = (event) => {
      if (
        event.origin !== RIS_PORTAL_ORIGIN ||
        event.source !== window.opener ||
        event.data?.type !== 'RIS_RMS_REAUTH_FAILED'
      ) return;
      setAwaitingRoleSelection(false);
      setLaunchError(event.data.message || 'Unable to return to the RMS role selection.');
      navigate('/login', { replace: true });
    };
    const fallback = window.setTimeout(() => window.location.replace(RIS_PORTAL_URL), 20000);
    window.addEventListener('message', handleReauthFailure);
    return () => {
      window.clearTimeout(fallback);
      window.removeEventListener('message', handleReauthFailure);
    };
  }, [awaitingRoleSelection, navigate]);

  const handleSsoRoleSelect = (roleKey) => {
    if (!ssoSelection) return;
    const selectedRole = ssoSelection.roles.find((role) => role.key === roleKey);
    if (!selectedRole) return;

    const user = {
      ...ssoSelection.user,
      roleId: selectedRole.roleId,
      roleName: selectedRole.roleName,
    };
    const dashboardPath = getDashboardPath(selectedRole.role);
    localStorage.setItem('token', user.token);
    localStorage.setItem('user', JSON.stringify(user));
    localStorage.setItem('userId', user.userId || '');
    localStorage.setItem('userRole', selectedRole.role);
    localStorage.setItem('userName', user.employeeName || '');
    localStorage.setItem('employeeName', user.employeeName || '');
    localStorage.setItem('roleName', selectedRole.roleName);
    localStorage.setItem('companyName', user.companyName || '');
    localStorage.setItem('companyId', user.companyId || '');
    localStorage.setItem('employeeId', user.employeeId || '');
    localStorage.setItem('roleId', selectedRole.roleId || '');
    localStorage.setItem('email', user.email || '');
    localStorage.setItem('isAuthenticated', 'true');
    localStorage.setItem('rmsSsoSession', 'true');
    setUserRole(selectedRole.role);
    setIsAuthenticated(true);
    try {
      sessionStorage.setItem('rms.ssoLastSelection', JSON.stringify(ssoSelection));
    } catch { /* ignore */ }
    setSsoSelection(null);
    navigate(dashboardPath, { replace: true });
  };

  // Sync auth state when localStorage changes in another tab
  useEffect(() => {
    const sync = () => {
      const s = getInitialAuthState();
      setIsAuthenticated(s.isAuthenticated);
      setUserRole(s.userRole);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const handleLogin = (role) => {
    setIsAuthenticated(true);
    setUserRole(role);
    localStorage.removeItem('rmsSsoSession');
    localStorage.setItem('isAuthenticated', 'true');
    localStorage.setItem('userRole', role);

    const params = new URLSearchParams(location.search);
    const redirect = params.get('redirect');
    if (redirect && redirect.startsWith('/') && !redirect.startsWith('/login')) {
      navigate(redirect, { replace: true });
    } else {
      navigate(getDashboardPath(role), { replace: true });
    }
  };

  const handleLogout = () => {
    const returnToRisPortal = localStorage.getItem('rmsSsoSession') === 'true';
    setIsAuthenticated(false);
    setUserRole('');
    setLaunchError('');
    [
      'isAuthenticated', 'userRole', 'userName', 'userId', 'user', 'token', 'rmsSsoSession',
      'employeeName', 'roleName', 'companyName', 'companyId', 'employeeId', 'roleId', 'email',
    ].forEach((key) => localStorage.removeItem(key));
    if (returnToRisPortal) {
      try {
        const last = sessionStorage.getItem('rms.ssoLastSelection');
        if (last) {
          setSsoSelection(JSON.parse(last));
          navigate('/login', { replace: true });
          return;
        }
      } catch { /* ignore */ }
      setSsoSelection(null);
      window.location.replace(RIS_PORTAL_URL);
      return;
    }
    setSsoSelection(null);
    navigate('/login', { replace: true });
  };

  if (launchPending) {
    return <main className="min-h-screen flex items-center justify-center">Signing you in to RMS…</main>;
  }
  if (awaitingRoleSelection) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center gap-4">
        <p>Getting a fresh RMS role selection from RIS Portal…</p>
        <a className="font-semibold text-blue-600 hover:text-blue-700" href={RIS_PORTAL_URL}>Return to RIS Portal</a>
      </main>
    );
  }

  return (
    <>
      <Routes>
        {/* Root redirect */}
        <Route path="/" element={<Navigate to="/login" replace />} />

        {/* Public routes */}
        <Route
          path="/login"
          element={
            ssoSelection
              ? <LoginPage
                  ssoRoleOptions={ssoSelection.roles}
                  onSsoRoleSelect={handleSsoRoleSelect}
                  returnToRisPortalUrl={RIS_PORTAL_URL}
                />
              : launchError
              ? <LoginPage initialError={launchError} ssoRoleOptions={[]} returnToRisPortalUrl={RIS_PORTAL_URL} />
              : isAuthenticated
              ? <Navigate to={getDashboardPath(userRole)} replace />
              : <LoginPage onLogin={handleLogin} initialError={launchError} />
          }
        />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/404" element={<NotFound />} />

        {/* Authenticated shell — handles all role-prefixed routes via AppShell → AppRoutes */}
        <Route
          path="/*"
          element={
            isAuthenticated
              ? <RmsAccessBoundary onLogout={handleLogout}><AppShell userRole={userRole} onLogout={handleLogout} /></RmsAccessBoundary>
              : <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`} replace />
          }
        />
      </Routes>
      <Toaster />
    </>
  );
}

function App() {
  return (
    <Router>
      <AppContent />
    </Router>
  );
}

export default App;