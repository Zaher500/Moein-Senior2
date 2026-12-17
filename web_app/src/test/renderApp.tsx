import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import '../i18n';
import { AppProviders } from '../app/AppProviders';
import { routes } from '../app/router';
import { SESSION_KEY, loadSession } from '../features/auth/session';
import { createQueryClient } from '../shared/api/queryClient';

/** Renders the real routes and providers at `path`. Pass `token` to start logged in. */
export function renderApp(path = '/', { token }: { token?: string } = {}) {
  if (token) localStorage.setItem(SESSION_KEY, token);
  loadSession();
  const queryClient = createQueryClient();
  // Same retry policy, but no backoff wait in tests.
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    queries: { ...queryClient.getDefaultOptions().queries, retryDelay: 0 },
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...result, router, queryClient };
}
