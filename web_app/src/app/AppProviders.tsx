import { QueryClientProvider, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { clearAssistantStorage } from '../features/assistant/storage';
import { subscribeSessionEnded } from '../features/auth/session';
import { LogoutHost } from '../features/auth/LogoutHost';
import { ToastProvider, useToast } from '../shared/ui/Toast';

export function AppProviders({ queryClient, children }: { queryClient: QueryClient; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider dismissLabel={t('common.dismiss')} secondsLabel={(seconds) => t('common.seconds', { seconds })}>
        <SessionEndedNotifier />
        <LogoutHost />
        {children}
      </ToastProvider>
    </QueryClientProvider>
  );
}

/**
 * When a session ends: drop all cached data (it belonged to that user) and, if the user did not
 * log out themselves, say why. The redirect to /login is done by <RequireAuth>.
 * The store fires once per session, so parallel 401s give one toast.
 */
function SessionEndedNotifier() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  useEffect(
    () =>
      subscribeSessionEnded((reason) => {
        queryClient.clear();
        clearAssistantStorage(); // drafts; here too, for when the assistant page was not opened
        if (reason === 'expired' || reason === 'unauthorized') {
          toast.show({ message: t('auth.sessionExpired'), tone: 'info' });
        }
      }),
    [queryClient, toast, t],
  );
  return null;
}
