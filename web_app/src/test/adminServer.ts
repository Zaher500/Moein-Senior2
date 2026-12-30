// The admin side of the Account service in memory, as admin_views.py, student_management_views.py, authorization.py
// and change_admin_password (views.py) answer: for the unit tests (msw), the browser tests (e2e/adminSupport.ts) and
// the preview. No app code here, so all can import it.

export interface ServerAdmin {
  user_id: string;
  username: string;
  email: string;
  phone: string | null;
  role: 'ADMIN' | 'MAIN_ADMIN';
  is_active: boolean;
  must_change_password: boolean;
  permissions: string[];
  created_at: string;
}
export interface ServerStudent {
  student_id: string;
  user_id: string;
  username: string;
  email: string;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}
export interface AdminReply {
  status: number;
  body: unknown;
}
type Body = Record<string, unknown>;

export const CODES = ['VIEW_STUDENTS', 'EDIT_STUDENTS', 'DELETE_STUDENTS', 'VIEW_COURSES', 'CREATE_COURSES', 'EDIT_COURSES', 'DELETE_COURSES'];
export const adminId = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const studentId = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const TEMPORARY = 'kq7TzX-3fVb_9LmWc2RdYh5NsPa8Ue1G';
const COMMON = ['password', 'password1', 'password123', 'qwerty123', 'iloveyou', '12345678'];

export const makeAdmin = (n: number, more: Partial<ServerAdmin> = {}): ServerAdmin => ({
  user_id: adminId(n),
  username: `admin${n}`,
  email: `admin${n}@example.com`,
  phone: null,
  role: 'ADMIN',
  is_active: true,
  must_change_password: false,
  permissions: [],
  created_at: '2026-11-02T09:00:00Z',
  ...more,
});
export const makeStudent = (n: number, more: Partial<ServerStudent> = {}): ServerStudent => ({
  student_id: studentId(n),
  user_id: `d${studentId(n).slice(1)}`,
  username: `student${n}`,
  email: `student${n}@example.com`,
  phone: null,
  is_active: true,
  created_at: new Date(Date.UTC(2026, 9, 1 + n)).toISOString(),
  ...more,
});

/** `me`: who is logged in. */
export function adminServer(me: ServerAdmin, password = 'old-Secret-9') {
  const server = {
    me,
    password,
    admins: [] as ServerAdmin[],
    students: [] as ServerStudent[],
    /** Every session of `me` is over. */
    ended: false,
    down: false,
    /** No answer comes, although it is done. By request, as in `calls`. */
    lose: [] as string[],
    /** Each 403 on an admin request: the real service writes them into the admins' log. */
    refusals: [] as string[],
    calls: [] as string[],
    bodies: [] as Body[],
    /** Null: no answer. */
    answer(method: string, url: URL, body: Body = {}): AdminReply | null {
      const call = `${method} ${url.pathname}${url.search}`;
      server.calls.push(call);
      if (method !== 'GET') server.bodies.push(body);
      if (server.down) return { status: 503, body: { error: 'Cannot connect to service' } };
      if (server.ended && url.pathname !== '/api/login/') return { status: 401, body: { error: 'Token invalid or revoked' } };
      const reply = route(method, url, body);
      if (reply.status === 403) server.refusals.push(call);
      return server.lose.includes(`${method} ${url.pathname}`) ? null : reply;
    },
  };
  const ok = (body: unknown, status = 200): AdminReply => ({ status, body });
  const no = (detail: string): AdminReply => ({ status: 403, body: { detail } });
  const bad = (body: Body): AdminReply => ({ status: 400, body });
  const missing = ok({ detail: 'No User matches the given query.' }, 404);
  const user = () => {
    const { user_id, username, email, phone, role, must_change_password } = server.me;
    return { user_id, username, email, phone, role, must_change_password };
  };
  const everyone = () => [server.me, ...server.admins, ...server.students];

  function taken(body: Body, except?: string): Body | null {
    for (const [field, text] of [['username', 'Username already exists'], ['email', 'Email already exists']] as const) {
      const value = body[field];
      if (typeof value === 'string' && everyone().some((one) => one.user_id !== except && one[field].toLowerCase() === value.toLowerCase())) return { [field]: [text] };
    }
    return null;
  }
  const wrongCodes = (codes: unknown) => !Array.isArray(codes) || new Set(codes).size !== codes.length || codes.some((code) => !CODES.includes(code));

  function change(body: Body): AdminReply {
    const { current_password: current, new_password: next, confirm_password: again } = body as Record<string, string>;
    if (!current || !next || !again) return bad({ error: 'All password fields are required' });
    if (current !== server.password) return bad({ error: 'Incorrect current password' });
    if (next !== again) return bad({ error: 'Passwords do not match' });
    if (next === server.password) return bad({ error: 'New password must be different' });
    const errors = [
      next.toLowerCase().includes(server.me.username.toLowerCase()) && 'The password is too similar to the username.',
      next.toLowerCase().includes(server.me.email.split('@')[0].toLowerCase()) && server.me.email.split('@')[0] !== server.me.username && 'The password is too similar to the email.',
      next.length < 8 && 'This password is too short. It must contain at least 8 characters.',
      COMMON.includes(next.toLowerCase()) && 'This password is too common.',
      /^\d+$/.test(next) && 'This password is entirely numeric.',
    ].filter(Boolean);
    if (errors.length) return bad({ errors });
    server.password = next;
    server.me.must_change_password = false;
    server.ended = true;
    return ok({ message: 'Password changed successfully' });
  }

  function forStudents(method: string, url: URL, body: Body): AdminReply {
    const [, id, action] = url.pathname.match(/^\/api\/admin\/students\/(?:([^/]+)\/)?(?:(\w+)\/)?$/)!;
    const code = action ? 'DELETE_STUDENTS' : method === 'GET' ? 'VIEW_STUDENTS' : 'EDIT_STUDENTS';
    if (server.me.role !== 'MAIN_ADMIN' && !server.me.permissions.includes(code)) return no('Insufficient permissions');
    if (!id) {
      const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();
      const page = Number(url.searchParams.get('page') ?? 1);
      const found = server.students.filter((one) => [one.username, one.email].some((text) => text.toLowerCase().includes(search)));
      if (page > Math.max(1, Math.ceil(found.length / 20))) return ok({ detail: 'Invalid page.' }, 404);
      // The addresses are the service's own: nobody may use them.
      const at = (n: number) => `http://127.0.0.1:8000/api/admin/students/?page=${n}`;
      return ok({ count: found.length, next: page * 20 < found.length ? at(page + 1) : null, previous: page > 1 ? at(page - 1) : null, results: found.slice((page - 1) * 20, page * 20) });
    }
    const student = server.students.find((one) => one.student_id === id);
    if (!student) return missing;
    if (action) {
      student.is_active = action === 'reactivate';
      return ok({ message: 'ok', student_id: id });
    }
    if (method === 'GET') return ok({ ...student });
    if (!student.is_active) return ok({ error: 'Cannot edit an inactive student' }, 409);
    const wrong = taken(body, student.user_id);
    if (wrong) return bad(wrong);
    Object.assign(student, body);
    return ok({ ...student });
  }

  function forAdmins(method: string, path: string, body: Body): AdminReply {
    if (server.me.role !== 'MAIN_ADMIN') return no('Main Admin access required');
    if (method === 'GET') return ok({ admins: server.admins.map((admin) => ({ ...admin, permissions: [...admin.permissions].sort() })) });
    if (path === '/api/admin/create/') {
      const wrong = taken(body);
      if (wrong) return bad(wrong);
      if (wrongCodes(body.permissions)) return bad({ permissions: ['Invalid'] });
      const admin = makeAdmin(server.admins.length + 1, { username: String(body.username), email: String(body.email).toLowerCase(), permissions: body.permissions as string[], must_change_password: true });
      server.admins.push(admin);
      return ok({ message: 'Admin created successfully', ...admin, temporary_password: TEMPORARY }, 201);
    }
    const [, id, action] = path.match(/^\/api\/admin\/([^/]+)\/(\w+)\/$/)!;
    const admin = server.admins.find((one) => one.user_id === id);
    if (!admin) return missing;
    if (action === 'permissions') {
      if (wrongCodes(body.permissions)) return bad({ permissions: ['Invalid'] });
      admin.permissions = body.permissions as string[];
    } else if (action === 'edit') {
      const wrong = taken(body, id);
      if (wrong) return bad(wrong);
      Object.assign(admin, body);
    } else admin.is_active = action === 'reactivate';
    return ok({ message: 'ok', user_id: id });
  }

  function route(method: string, url: URL, body: Body): AdminReply {
    const path = url.pathname;
    if (path === '/api/me/') return ok({ user: { ...user(), created_at: server.me.created_at }, student: null });
    if (path === '/api/login/') {
      if (body.username !== server.me.username || body.password !== server.password) return { status: 401, body: { non_field_errors: ['Invalid username or password'] } };
      return ok({ message: 'Login successful', token: 'set by the caller', user: user(), student: null });
    }
    if (path === '/api/edit/') {
      if (server.me.must_change_password) return no('Password change required');
      const wrong = taken(body, server.me.user_id);
      if (wrong) return bad(wrong);
      Object.assign(server.me, body);
      return ok({ message: 'Account updated successfully', user: user() });
    }
    if (path === '/api/admin/change-password/') return change(body);
    if (server.me.must_change_password) return no('Password change required');
    return path.startsWith('/api/admin/students/') ? forStudents(method, url, body) : forAdmins(method, path, body);
  }
  return server;
}
export type AdminServer = ReturnType<typeof adminServer>;

const NAMES = ['سارة أحمد', 'omar_khaled', 'لينا محمود', 'yousef.h', 'نور الدين علي', 'maya_s', 'خالد يوسف', 'dana.salem', 'ريم حسن', 'karim_n'];

/** Data to look at: a few admins, and `count` students (some inactive). */
export function fillAdmin(server: AdminServer, count = 45) {
  server.admins = [
    makeAdmin(1, { username: 'هالة سعيد', email: 'hala.saeed@example.com', permissions: ['VIEW_STUDENTS', 'EDIT_STUDENTS', 'DELETE_STUDENTS'] }),
    makeAdmin(2, { username: 'sami_admin', email: 'sami@example.com', permissions: ['VIEW_STUDENTS', 'VIEW_COURSES'], must_change_password: true }),
    makeAdmin(3, { username: 'رنا قاسم', email: 'rana@example.com', is_active: false }),
  ];
  server.students = Array.from({ length: count }, (_, i) => {
    const name = NAMES[i % NAMES.length];
    return makeStudent(i + 1, { username: i < NAMES.length ? name : `${name} ${Math.floor(i / NAMES.length) + 1}`, phone: i % 3 ? null : `09331234${String(i).padStart(2, '0')}`, is_active: i % 9 !== 4 });
  });
  return server;
}
