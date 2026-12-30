import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from '../shared/api/queryClient';
import { AppProviders } from './AppProviders';
import { AppErrorBoundary } from './errors/ErrorPage';
import { createAppRouter } from './router';

export const queryClient = createQueryClient();
const router = createAppRouter();

export function App() {
  return (
    <AppErrorBoundary>
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    </AppErrorBoundary>
  );
}
