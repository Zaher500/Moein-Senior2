import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import './i18n';
import { connectApiToSession, loadSession, startSessionSync } from './features/auth/session';
import { askForMe } from './features/auth/useMe';
import { startPreferenceSync } from './theme/preferences';
import { App, queryClient } from './app/App';

startPreferenceSync();
loadSession(); // read the stored token before the first render: no login-page flash
connectApiToSession();
startSessionSync();
askForMe(queryClient);

// A file dropped outside a drop zone must not make the browser open it and leave the app: refuse
// the drop (no-drop cursor) unless a drop zone or the course page already accepted it.
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (event) => {
    if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'none';
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
