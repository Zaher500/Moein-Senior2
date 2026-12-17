import { createBrowserRouter, type RouteObject } from 'react-router';
import { HomePlaceholder } from '../features/home/HomePlaceholder';

// Checkpoint A routes. Auth routes and guards come in checkpoint B, the shell in C.
const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: '/dev/styleguide',
        lazy: async () => ({ Component: (await import('../features/dev/StyleguidePage')).default }),
      },
    ]
  : [];

export const routes: RouteObject[] = [{ path: '/', Component: HomePlaceholder }, ...devRoutes];

export const router = createBrowserRouter(routes);
