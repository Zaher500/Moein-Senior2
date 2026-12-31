import { lazy, Suspense, type ComponentType } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router';
import { FullPageLoader } from '../../app/boot/FullPageLoader';
import type { TitleKey } from '../../app/routeMeta';
import { ADMIN_ROLES, RequireRole, useCurrentUser } from '../auth/guards';

// The admin panel's part of the first download: who may open it. Its code is asked for when one of these is drawn,
// after the role is known. (A route's `lazy` would start with the click, so students would download it too.)
const adminChunk = () => import('./adminChunk');
type Page = { [K in keyof Awaited<ReturnType<typeof adminChunk>>]: Awaited<ReturnType<typeof adminChunk>>[K] extends ComponentType ? K : never }[keyof Awaited<ReturnType<typeof adminChunk>>];
const page = (name: Page) => lazy(async () => ({ default: (await adminChunk())[name] as ComponentType }));
const AdminShell = page('AdminShell');
const FirstPassword = page('FirstPasswordPage');
const mainPage = (name: 'AdminsPage' | 'LogsPage') => {
  const Page = lazy(async () => ({ default: (await import('./mainAdminChunk'))[name] }));
  return () => (
    <RequireRole roles={['MAIN_ADMIN']} to="/admin">
      <Page />
    </RequireRole>
  );
};

const PASSWORD_PATH = '/admin/password';

/** Until the temporary password is changed, that is the only page. */
function AdminArea() {
  const { user } = useCurrentUser();
  const first = user.must_change_password;
  if (first !== (useLocation().pathname === PASSWORD_PATH)) return <Navigate to={first ? PASSWORD_PATH : '/admin'} replace />;
  return <Suspense fallback={<FullPageLoader />}>{first ? <FirstPassword /> : <AdminShell />}</Suspense>;
}

const route = (path: string, titleKey: TitleKey, Component?: ComponentType): RouteObject => ({ path, handle: { titleKey }, Component });

export const adminRoute: RouteObject = {
  path: '/admin',
  handle: { titleKey: 'admin.title' },
  element: (
    <RequireRole roles={ADMIN_ROLES}>
      <AdminArea />
    </RequireRole>
  ),
  children: [
    { index: true, Component: page('AdminIndex') },
    route('password', 'admin.password'),
    route('students', 'admin.students', page('StudentsPage')),
    route('students/:studentId', 'admin.students', page('StudentPage')),
    route('students/:studentId/courses/:courseId', 'admin.courses', page('CoursePage')),
    // Courses had a page of their own; now they are on the student's.
    { path: 'courses', element: <Navigate to="/admin/students" replace /> },
    route('account', 'admin.account', page('MyAccountPage')),
    route('admins', 'admin.admins', mainPage('AdminsPage')),
    route('logs', 'admin.logs', mainPage('LogsPage')),
  ],
};
