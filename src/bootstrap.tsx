import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, useLocation } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, configurationError, isDemo } from './lib/firebase-auth';
import { AUTH_RECOVERY_TIMEOUT_MS, authError, signInWithGoogle } from './lib/google-signin';
import { BYLAWS_NOTICE_PATH } from './lib/bylaws-notice';
import { errorMessage } from './lib/utils';
import { reportError } from './lib/telemetry';
import { PreferencesProvider } from './lib/preferences';
import { ToastProvider } from './components/ui';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { AppLoading, SiteFooter } from './components/SiteChrome';
import { LoginScreen } from './pages/Login';
import { AuthCallback } from './pages/AuthCallback';
import { NativeLifecycle } from './native/NativeLifecycle';

const MemberApp = lazy(() => import('./MemberApp'));

function Entry() {
  const {pathname} = useLocation();
  const [checking, setChecking] = useState(Boolean(auth));
  const [entered, setEntered] = useState(isDemo);
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(configurationError);

  useEffect(() => {
    if (!auth || entered) return;
    const onError = (error: unknown) => {
      reportError(error, { context: 'member-bootstrap', kind: 'auth' });
      setChecking(false);
      setProblem(errorMessage(error));
    };
    const timeout = window.setTimeout(() => {
      onError(authError('auth/auth-state-timeout', '로그인 상태를 확인하지 못했어요. 다시 시도해 주세요.'));
    }, AUTH_RECOVERY_TIMEOUT_MS);
    const unsubscribe = onAuthStateChanged(auth, user => {
      window.clearTimeout(timeout);
      setChecking(false);
      if (user) setEntered(true);
    }, error => {
      window.clearTimeout(timeout);
      onError(error);
    });
    return () => { window.clearTimeout(timeout); unsubscribe(); };
  }, [entered]);

  async function login() {
    if (!auth || signingIn) return;
    setProblem(null);
    setSigningIn(true);
    try {
      await signInWithGoogle(auth);
      setEntered(true);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSigningIn(false);
    }
  }

  if (pathname.replace(/\/$/, '') === '/rules') return <Navigate to={BYLAWS_NOTICE_PATH} replace/>;
  if (pathname === '/auth/callback') return <AuthCallback/>;
  if (entered) return <Suspense fallback={<AppLoading/>}><MemberApp/></Suspense>;
  if (checking) return <AppLoading/>;
  return <PreferencesProvider><ToastProvider>
    <div className="login-auth-shell">
      <LoginScreen onLogin={login} onChangeAccount={login} loading={signingIn} isDemo={false} error={problem}/>
      <SiteFooter/>
    </div>
  </ToastProvider></PreferencesProvider>;
}

export function mountApp() {
  ReactDOM.createRoot(document.getElementById('root')!).render(<StrictMode>
    <AppErrorBoundary><BrowserRouter><NativeLifecycle/><Entry/></BrowserRouter></AppErrorBoundary>
  </StrictMode>);
}
