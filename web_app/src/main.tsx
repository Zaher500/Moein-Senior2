import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import './i18n';
import { connectApiToSession, loadSession, startSessionSync } from './features/auth/session';
import { startPreferenceSync } from './theme/preferences';
import { App } from './app/App';

startPreferenceSync();
loadSession(); // read the stored token before the first render: no login-page flash
connectApiToSession();
startSessionSync();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
