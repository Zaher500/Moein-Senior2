import { Navigate, createBrowserRouter, type RouteObject } from 'react-router';
import { AdminPlaceholder } from '../features/admin/AdminPlaceholder';
import { AuthLayout } from '../features/auth/AuthLayout';
import { ADMIN_ROLES, RequireAuth, RequireGuest, RequireRole } from '../features/auth/guards';
import { LoginPage } from '../features/auth/LoginPage';
import { SignupPage } from '../features/auth/SignupPage';
import { VerifyEmailPage } from '../features/auth/VerifyEmailPage';
import { RoleHome } from '../features/home/HomePlaceholder';

const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: '/dev/styleguide',
        lazy: async () => ({ Component: (await import('../features/dev/StyleguidePage')).default }),
      },
    ]
  : [];

export const routes: RouteObject[] = [
  {
    element: <RequireGuest />,
    children: [
      {
        Component: AuthLayout,
        children: [
          { path: '/login', Component: LoginPage },
          { path: '/signup', Component: SignupPage },
          { path: '/verify-email', Component: VerifyEmailPage },
        ],
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      { path: '/', Component: RoleHome },
      {
        path: '/admin',
        element: (
          <RequireRole roles={ADMIN_ROLES}>
            <AdminPlaceholder />
          </RequireRole>
        ),
      },
    ],
  },
  ...devRoutes,
  // A proper "not found" page comes with the shell (checkpoint C).
  { path: '*', element: <Navigate to="/" replace /> },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
