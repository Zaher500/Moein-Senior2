import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from '../shared/api/queryClient';
import { AppProviders } from './AppProviders';
import { createAppRouter } from './router';

const queryClient = createQueryClient();
const router = createAppRouter();

export function App() {
  return (
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>
  );
}
