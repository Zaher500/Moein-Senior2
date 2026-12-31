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
export interface ServerAction {
  id: number;
  action: string;
  status: string;
  actor_id: string;
  actor_username: string;
  actor_role: string;
  target_type: string;
  target_id: string | null;
  target_username: string | null;
  changes: Record<string, { before: unknown; after: unknown }>;
  reason: string;
  created_at: string;
}
export interface ServerUpload {
  id: number;
  user_id: string;
  student_id: string;
  service: string;
  files: { name: string; size: number; content_type: string }[];
  status: string;
  status_code: number;
  reason: string;
  created_at: string;
}
export interface ServerFailedCode {
  id: number;
  email: string;
  purpose: string;
  retry_count: number;
  failure_reason: string;
  failed_at: string;
}
export interface ServerCourse {
  course_id: string;
  student_id: string;
  course_name: string;
  course_teacher: string | null;
  created_at: string;
  updated_at: string;
}
export interface ServerLecture {
  lecture_id: string;
  course_id: string;
  lecture_name: string;
  summary_status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  created_at: string;
  /** The type of its file; null: there is none. */
  type: string | null;
}
export interface AdminReply {
  status: number;
  body: unknown;
  /** In place of `body`: a file of this type. */
  file?: string;
}
type Body = Record<string, unknown>;

export const CODES = ['VIEW_STUDENTS', 'EDIT_STUDENTS', 'DELETE_STUDENTS', 'VIEW_COURSES', 'CREATE_COURSES', 'EDIT_COURSES', 'DELETE_COURSES'];
export const adminId = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const studentId = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const courseId = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const lectureId = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const TEMPORARY = 'kq7TzX-3fVb_9LmWc2RdYh5NsPa8Ue1G';
const ACTIONS = ['CREATE_ADMIN', 'LIST_ADMINS', 'EDIT_ADMIN', 'UPDATE_ADMIN_PERMISSIONS', 'DEACTIVATE_ADMIN', 'REACTIVATE_ADMIN', 'LIST_STUDENTS', 'VIEW_STUDENT_DETAILS', 'EDIT_STUDENT', 'DEACTIVATE_STUDENT', 'REACTIVATE_STUDENT',
  'LIST_STUDENT_COURSES', 'VIEW_COURSE_DETAILS', 'CREATE_COURSE', 'EDIT_COURSE', 'DELETE_COURSE', 'LIST_COURSE_LECTURES', 'VIEW_LECTURE_DETAILS', 'CREATE_LECTURE', 'EDIT_LECTURE', 'DELETE_LECTURE', 'VIEW_LECTURE_FILE'];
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
export const makeCourse = (n: number, more: Partial<ServerCourse> = {}): ServerCourse => ({
  course_id: courseId(n), student_id: studentId(1), course_name: `Course ${n}`, course_teacher: `Teacher ${n}`,
  created_at: '2026-11-20T09:00:00Z', updated_at: '2026-11-20T09:00:00Z', ...more,
});
export const makeLecture = (n: number, more: Partial<ServerLecture> = {}): ServerLecture => ({
  lecture_id: lectureId(n), course_id: courseId(1), lecture_name: `Lecture ${n}`, summary_status: 'READY', created_at: '2026-12-01T09:00:00Z', type: 'application/pdf', ...more,
});

/** `me`: who is logged in. */
export function adminServer(me: ServerAdmin, password = 'old-Secret-9') {
  const server = {
    me,
    password,
    admins: [] as ServerAdmin[],
    students: [] as ServerStudent[],
    /** Newest first, as the service sends them. */
    actions: [] as ServerAction[],
    uploads: [] as ServerUpload[],
    codes: [] as ServerFailedCode[],
    courses: [] as ServerCourse[],
    lectures: [] as ServerLecture[],
    /** Only the Course service is down. */
    coursesDown: false,
    /** RAG is down: nothing can be deleted. */
    ragDown: false,
    /** Only the Notification service (the failed codes) is down. */
    codesDown: false,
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

  /** One page of a log, with the filters of audit_views.py and student_upload_audit_views.py. */
  function forLog(url: URL, all: object[], filters: Record<string, readonly string[] | null>): AdminReply {
    if (server.me.role !== 'MAIN_ADMIN') return no('Main Admin access required');
    let found = all as Array<Record<string, unknown>>;
    for (const [name, known] of Object.entries(filters)) {
      const value = url.searchParams.get(name);
      if (!value) continue;
      if (known && !known.includes(value)) return bad({ error: `Invalid ${name} filter` });
      found = found.filter((one) => one[name] === value);
    }
    const page = Number(url.searchParams.get('page') ?? 1);
    if (page > Math.max(1, Math.ceil(found.length / 20))) return ok({ detail: 'Invalid page.' }, 404);
    const at = `http://127.0.0.1:8000${url.pathname}?page=`;
    return ok({ count: found.length, next: page * 20 < found.length ? at + (page + 1) : null, previous: page > 1 ? at + (page - 1) : null, results: found.slice((page - 1) * 20, page * 20) });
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

  /** Course: admin_course_views.py, admin_lecture_views.py, admin_lecture_upload.py. */
  function forCourses(method: string, path: string, body: Body): AdminReply {
    if (server.coursesDown) return { status: 503, body: { error: 'Cannot connect to service' } };
    const code = { GET: 'VIEW_COURSES', POST: 'CREATE_COURSES', PATCH: 'EDIT_COURSES' }[method] ?? 'DELETE_COURSES';
    if (server.me.role !== 'MAIN_ADMIN' && !server.me.permissions.includes(code)) return { status: 403, body: { error: 'Insufficient permissions' } };
    const [, studentsId, id, lectures, one, file] = path.match(/^\/api\/courses\/admin\/(?:students\/([^/]+)\/|([^/]+)\/(?:(lectures)\/(?:([^/]+)\/(file\/)?)?)?)$/)!;
    const none = (what: string) => ok({ detail: `No ${what} matches the given query.` }, 404);
    const rag = { status: 503, body: { error: 'Could not remove lecture content from search. Try again.' } };
    const course = server.courses.find((it) => it.course_id === id);
    const mine = () => server.lectures.filter((it) => it.course_id === id);
    const show = (it: ServerCourse) => ({ ...it, lecture_count: server.lectures.filter((l) => l.course_id === it.course_id).length });
    const showLecture = ({ type, ...it }: ServerLecture) => ({
      ...it, student_id: course!.student_id, course_info: { course_id: it.course_id, course_name: course!.course_name }, updated_at: it.created_at,
      has_file: !!type, file_url: type && `/api/courses/admin/${it.course_id}/lectures/${it.lecture_id}/file/`,
    });
    if (studentsId) {
      if (!server.students.some((it) => it.student_id === studentsId)) return ok({ error: 'Student not found' }, 404);
      if (method === 'POST') {
        const added = makeCourse(100 + server.courses.length, { ...body, student_id: studentsId });
        server.courses.unshift(added);
        return ok(show(added), 201);
      }
      const found = server.courses.filter((it) => it.student_id === studentsId);
      return ok({ count: found.length, courses: found.map(show) });
    }
    if (!course) return none('Course');
    if (!lectures) {
      if (method === 'PATCH') Object.assign(course, body);
      if (method !== 'DELETE') return ok(show(course));
      if (server.ragDown) return rag;
      server.courses = server.courses.filter((it) => it !== course);
      server.lectures = server.lectures.filter((it) => it.course_id !== id);
      return ok({ message: 'Course and all lectures deleted', deleted_course: course.course_name });
    }
    if (!one) {
      if (method === 'GET') return ok({ count: mine().length, lectures: mine().map(showLecture) });
      const added = makeLecture(100 + server.lectures.length, { course_id: id, lecture_name: String(body.lecture_name), summary_status: 'PROCESSING', created_at: new Date().toISOString() });
      server.lectures.push(added);
      return ok({ message: 'Lecture uploaded successfully', lecture: showLecture(added) }, 201);
    }
    const lecture = mine().find((it) => it.lecture_id === one);
    if (!lecture) return none('Lecture');
    if (file) return lecture.type ? { status: 200, body: null, file: lecture.type } : ok({ error: 'Lecture file not found' }, 404);
    if (method === 'PATCH') {
      const name = String(body.lecture_name);
      if (name === lecture.lecture_name) return bad({ error: 'New name is identical to current name' });
      if (mine().some((it) => it !== lecture && it.lecture_name.toLowerCase() === name.toLowerCase())) return bad({ error: 'Lecture name already exists' });
      lecture.lecture_name = name;
    }
    if (method !== 'DELETE') return ok(showLecture(lecture));
    if (server.ragDown) return rag;
    server.lectures = server.lectures.filter((it) => it !== lecture);
    return ok({ message: 'Lecture deleted successfully', deleted_lecture: lecture.lecture_name });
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
    if (path === '/api/notifications/failed-otps/') {
      if (server.codesDown) return { status: 503, body: { error: 'Cannot connect to notification service' } };
      return server.me.role === 'MAIN_ADMIN' ? ok(server.codes.slice(0, 50)) : { status: 403, body: { error: 'Main Admin access required' } };
    }
    if (path.startsWith('/api/courses/admin/')) return forCourses(method, path, body);
    const results = ['SUCCESS', 'FAILED'];
    if (path === '/api/admin/audit-logs/') return forLog(url, server.actions, { action: ACTIONS, status: results });
    if (path === '/api/admin/student-upload-audit-logs/') return forLog(url, server.uploads, { student_id: null, service: ['COURSE', 'CHATBOT', 'STT', 'QUIZ'], status: results });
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
  server.courses = [
    makeCourse(1, { course_name: 'أمن المعلومات', course_teacher: 'د. فهد الحربي' }),
    makeCourse(2, { course_name: 'Software Testing and Quality Assurance for Large Distributed Systems', course_teacher: null }),
  ];
  server.lectures = [
    makeLecture(1, { lecture_name: 'المحاضرة الأولى - مقدمة في التشفير', type: 'application/pdf' }),
    makeLecture(2, { lecture_name: 'Lecture 02 - Access Control Models and Multi-Factor Authentication', type: WORD }),
    makeLecture(3, { lecture_name: 'المحاضرة الثالثة', summary_status: 'PROCESSING', created_at: new Date(Date.now() - 60_000).toISOString() }),
    makeLecture(4, { lecture_name: 'Lecture 04', summary_status: 'FAILED', type: null }),
  ];
  fillLogs(server);
  return server;
}

const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(Date.UTC(2026, 11, 30, 15, 20) - hoursAgo * HOUR).toISOString();
export const makeAction = (n: number, more: Partial<ServerAction> = {}): ServerAction => ({
  id: 1000 - n, action: 'EDIT_STUDENT', status: 'SUCCESS', actor_id: adminId(1), actor_username: 'هالة سعيد', actor_role: 'ADMIN',
  target_type: 'STUDENT', target_id: studentId(1), target_username: 'سارة أحمد', changes: {}, reason: '', created_at: at(n * 5), ...more,
});
export const makeUpload = (n: number, more: Partial<ServerUpload> = {}): ServerUpload => ({
  id: 1000 - n, user_id: `d${studentId(1).slice(1)}`, student_id: studentId(1), service: 'COURSE', files: [{ name: 'lecture.pdf', size: 204_800, content_type: 'application/pdf' }],
  status: 'SUCCESS', status_code: 201, reason: '', created_at: at(n * 3), ...more,
});
export const makeFailedCode = (n: number, more: Partial<ServerFailedCode> = {}): ServerFailedCode => ({
  id: 1000 - n, email: `person${n}@example.com`, purpose: 'REGISTRATION', retry_count: 3, failure_reason: 'SMTP_RECIPIENT_REFUSED', failed_at: at(n * 7), ...more,
});

/** Every kind of entry, over a few pages. */
export function fillLogs(server: AdminServer) {
  const boss = { actor_id: server.me.user_id, actor_username: server.me.username, actor_role: 'MAIN_ADMIN', target_type: 'ADMIN', target_id: adminId(2), target_username: 'sami_admin' };
  const refused = { status: 'FAILED', actor_username: 'sami_admin', target_username: null, reason: 'Insufficient permissions' };
  const was = (before: unknown, after: unknown) => ({ before, after });
  const kinds: Partial<ServerAction>[] = [
    { ...boss, action: 'UPDATE_ADMIN_PERMISSIONS', changes: { permissions: was(['VIEW_STUDENTS'], ['VIEW_COURSES', 'VIEW_STUDENTS']) } },
    { ...refused, action: 'EDIT_STUDENT' },
    { action: 'EDIT_STUDENT', changes: { email: was('sara.old@example.com', 'student1@example.com'), phone: was(null, '0933123400') } },
    { action: 'DEACTIVATE_STUDENT', target_id: studentId(5), target_username: 'نور الدين علي', changes: { is_active: was(true, false) } },
    { ...boss, action: 'CREATE_ADMIN', changes: { username: was(null, 'sami_admin'), email: was(null, 'sami@example.com'), role: was(null, 'ADMIN'), is_active: was(null, true), must_change_password: was(null, true), permissions: was(null, ['VIEW_STUDENTS']) } },
    { ...refused, action: 'LIST_STUDENTS', target_id: null },
    { action: 'REACTIVATE_STUDENT', target_id: studentId(2), target_username: 'omar_khaled', changes: { is_active: was(false, true) } },
    { ...boss, action: 'EDIT_ADMIN', target_id: adminId(1), target_username: 'هالة', changes: { username: was('هالة', 'هالة سعيد') } },
    { ...boss, action: 'DEACTIVATE_ADMIN', target_id: adminId(3), target_username: 'رنا قاسم', changes: { is_active: was(true, false) } },
    { action: 'EDIT_COURSE', target_type: 'COURSE', target_id: courseId(1), target_username: null, changes: { course_teacher: was('د. فهد', 'د. فهد الحربي') } },
    { action: 'CREATE_LECTURE', target_type: 'LECTURE', target_id: lectureId(1), target_username: null, changes: { student_id: was(null, studentId(1)), course_id: was(null, courseId(1)), lecture_id: was(null, lectureId(1)), lecture_name: was(null, 'المحاضرة الأولى - مقدمة في التشفير') } },
  ];
  server.actions = Array.from({ length: 45 }, (_, n) => makeAction(n, kinds[n % kinds.length]));
  const file = (name: string, size: number) => [{ name, size, content_type: '' }];
  const failed = (status_code: number, reason: string) => ({ status: 'FAILED', status_code, reason });
  const uploads: Partial<ServerUpload>[] = [
    { files: file('المحاضرة الأولى - مقدمة في الشبكات.pdf', 2_516_582) },
    { student_id: studentId(2), service: 'STT', files: file('Lecture 04 recording.m4a', 48_234_496) },
    { student_id: studentId(3), service: 'QUIZ', files: file('chapter-2.docx', 734_003), ...failed(415, 'INVALID_FILE_TYPE') },
    { student_id: studentId(4), service: 'CHATBOT', files: file('diagram.png', 91_022) },
    { student_id: studentId(400), files: file('notes.pdf', 1_048_576) },
    { student_id: studentId(2), files: file('كتاب المقرر كاملاً.pdf', 73_400_320), ...failed(413, 'FILE_TOO_LARGE') },
    { student_id: studentId(6), service: 'CHATBOT', files: [], ...failed(400, 'INVALID_MULTIPART') },
    { student_id: studentId(7), files: file('setup.pdf', 512_000), ...failed(422, 'MALICIOUS_FILE') },
  ];
  server.uploads = Array.from({ length: 45 }, (_, n) => makeUpload(n, uploads[n % uploads.length]));
  const reasons = ['SMTP_RECIPIENT_REFUSED', 'EMAIL_SEND_TIMEOUT', 'SMTP_AUTHENTICATION_FAILED', 'SMTP_CONNECTION_FAILED', 'EMAIL_SEND_FAILED'];
  server.codes = Array.from({ length: 60 }, (_, n) => makeFailedCode(n, { failure_reason: reasons[n % 5], purpose: n % 3 ? 'REGISTRATION' : 'PASSWORD_RESET' }));
}
