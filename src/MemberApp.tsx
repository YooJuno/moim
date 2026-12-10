import { useLocation } from 'react-router-dom';
import App from './App';
import { AppProvider } from './lib/store';
import { PreferencesProvider } from './lib/preferences';
import { ToastProvider } from './components/ui';
import { isYearEndSurveyRoute } from './lib/year-end-survey';

export default function MemberApp() {
  const { pathname, search } = useLocation();
  // A deep link to the survey needs membership, but not the board's posts or comments.
  const sectionPath = isYearEndSurveyRoute(pathname, search) ? null : pathname;
  return <AppProvider pathname={sectionPath}>
    <PreferencesProvider><ToastProvider><App/></ToastProvider></PreferencesProvider>
  </AppProvider>;
}
