import { render, waitFor } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import '../i18n';
import { AppProviders } from '../app/AppProviders';
import { routes } from '../app/router';
// Pages load lazily. Imported here (and, for the other pages, in their test files), the code is read before
// the first test starts: on a busy machine that test was the slowest and could run out of time.
import '../app/shell';
import '../features/auth/pages';
import '../features/home/homeChunk';
import { SESSION_KEY, loadSession } from '../features/auth/session';
import { createQueryClient } from '../shared/api/queryClient';
import { trackInAppNavigation } from '../shared/lib/usePageEnter';

/**
 * Renders the real routes and providers at `path`. Pass `token` to start logged in.
 * Resolves once the first route's lazy page chunks are loaded.
 */
export async function renderApp(path = '/', { token }: { token?: string } = {}) {
  if (token) localStorage.setItem(SESSION_KEY, token);
  loadSession();
  const queryClient = createQueryClient();
  // Same retry policy, but no backoff wait in tests.
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    queries: { ...queryClient.getDefaultOptions().queries, retryDelay: 0 },
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  trackInAppNavigation(router); // as in the app: motion only after an in-app navigation
  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await waitFor(() => {
    // The router renders in a transition: wait for the state *and* for the fallback to leave the DOM.
    if (!router.state.initialized || document.querySelector('[data-loading="page-chunk"]')) {
      throw new Error('route chunks still loading');
    }
  });
  return { ...result, router, queryClient };
}
