import { useLocation } from 'react-router-dom';
import App from './App';
import { AppProvider } from './lib/store';
import { PreferencesProvider } from './lib/preferences';
import { ToastProvider } from './components/ui';

export default function MemberApp() {
  const { pathname } = useLocation();
  return <AppProvider pathname={pathname}>
    <PreferencesProvider><ToastProvider><App/></ToastProvider></PreferencesProvider>
  </AppProvider>;
}
