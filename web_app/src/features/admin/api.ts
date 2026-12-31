import { request } from '../../shared/api/client';
import { isApiError } from '../../shared/api/errors';
import { noteDenied, type Permission } from './permissions';

// Admin endpoints of the Account service, through the gateway: admin_views.py, student_management_views.py and
// change_admin_password in views.py (web-app @ ed69564).

export interface Student {
  student_id: string;
  username: string;
  email: string;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Admin {
  user_id: string;
  username: string;
  email: string;
  is_active: boolean;
  must_change_password: boolean;
  permissions: string[];
}

export type PersonChanges = Partial<Record<'username' | 'email' | 'phone', string>>;

/** The server writes every 403 into the admins' log as a failed action, so what it refused is not asked for again. */
export async function noting<T>(permission: Permission | 'MAIN_ADMIN', ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (isApiError(error) && error.status === 403) noteDenied(permission);
    throw error;
  }
}
export const allowed = <T>(permission: Permission | 'MAIN_ADMIN', path: string, options?: Parameters<typeof request>[1]) => noting(permission, () => request<T>(`/api/admin/${path}`, options));
const patch = <T = unknown>(permission: Permission | 'MAIN_ADMIN', path: string, json: object = {}) => allowed<T>(permission, path, { method: 'PATCH', json });

export const PAGE_SIZE = 20;

/** `next` and `previous` in the answer are addresses of the service itself: only `count` is used. */
export const listStudents = (page: number, search: string, signal?: AbortSignal) =>
  allowed<{ count: number; results: Student[] }>('VIEW_STUDENTS', 'students/', { query: { page: String(page), ...(search && { search }) }, signal });
export const getStudent = (id: string, signal?: AbortSignal) => allowed<Student>('VIEW_STUDENTS', `students/${id}/`, { signal });
export const editStudent = (id: string, changes: PersonChanges) => patch<Student>('EDIT_STUDENTS', `students/${id}/`, changes);
export const setStudentActive = (id: string, active: boolean) => patch('DELETE_STUDENTS', `students/${id}/${active ? 'reactivate' : 'deactivate'}/`);

export const listAdmins = async (signal?: AbortSignal) => (await allowed<{ admins: Admin[] }>('MAIN_ADMIN', 'list/', { signal })).admins;
/** The temporary password comes only here, once. */
export const createAdmin = (json: { username: string; email: string; permissions: string[] }) =>
  allowed<{ username: string; temporary_password: string }>('MAIN_ADMIN', 'create/', { method: 'POST', json });
export const editAdmin = (id: string, changes: PersonChanges) => patch('MAIN_ADMIN', `${id}/edit/`, changes);
/** Replaces all of them. */
export const setPermissions = (id: string, permissions: string[]) => patch('MAIN_ADMIN', `${id}/permissions/`, { permissions });
export const setAdminActive = (id: string, active: boolean) => patch('MAIN_ADMIN', `${id}/${active ? 'reactivate' : 'deactivate'}/`);

export const changePassword = (json: { current_password: string; new_password: string; confirm_password: string }) =>
  request('/api/admin/change-password/', { method: 'POST', json });
