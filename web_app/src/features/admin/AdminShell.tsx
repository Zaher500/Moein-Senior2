import { Navigate } from 'react-router';
import { AccountMenu, ShellFrame, SidebarContent } from '../../app/shell';
import type { NavItem } from '../../app/shell/navItems';
import { useCurrentUser } from '../auth/guards';
import { AdminIcon } from './AdminIcon';
import { AppearanceButtons } from './AppearanceButtons';
import { useCan } from './permissions';

const STUDENTS: NavItem = { to: '/admin/students', titleKey: 'admin.students', icon: <AdminIcon name="students" /> };
const ADMINS: NavItem = { to: '/admin/admins', titleKey: 'admin.admins', icon: <AdminIcon name="admins" /> };
const COURSES: NavItem = { to: '/admin/courses', titleKey: 'admin.courses', icon: 'libraryBooks' };
const LOGS: NavItem = { to: '/admin/logs', titleKey: 'admin.logs', icon: <AdminIcon name="logs" /> };
const ACCOUNT: NavItem = { to: '/admin/account', titleKey: 'admin.account', icon: <AdminIcon name="account" /> };

/** What the menu shows: nothing that the server refused. */
function useSections() {
  const can = useCan();
  const { user } = useCurrentUser();
  const main = user.role === 'MAIN_ADMIN';
  return [...(can('VIEW_STUDENTS') ? [STUDENTS] : []), ...(main ? [ADMINS] : []), COURSES, ...(main ? [LOGS] : [])];
}

const AdminSidebar = ({ onNavigate }: { onNavigate?: () => void }) => <SidebarContent items={useSections()} last={ACCOUNT} tagline="admin.title" onNavigate={onNavigate} />;

/** The admin panel: the student's frame with its own menu. */
export function AdminShell() {
  return (
    <ShellFrame
      Sidebar={AdminSidebar}
      tools={
        <>
          <AppearanceButtons />
          <AccountMenu account={ACCOUNT} />
        </>
      }
    />
  );
}

/** /admin: the first page of the menu. */
export function AdminIndex() {
  const first = useSections()[0];
  return <Navigate to={first.to} replace />;
}
