// An Account service in memory for one student, as Account_User_service/account/views.py answers: for the unit
// tests (msw), the browser tests (e2e/accountSupport.ts) and the preview.

interface User {
  user_id: string;
  username: string;
  email: string;
  phone: string | null;
}

export interface Answer {
  status: number;
  body: unknown;
}

/** What goes wrong next. 'lost': it is done, and the answer never arrives. */
export type Trouble = 'lost' | 'down' | 'offline';

export function accountServer(first: Omit<User, 'phone'> & { phone?: string | null }, password: string) {
  const user = { phone: null as string | null, role: 'STUDENT', must_change_password: false, ...first };
  const server = {
    user,
    password,
    deleted: false,
    /** The Google account ("sub") the student signed up with. */
    google: null as string | null,
    /** The Google accounts that got a new student account, because the server did not know them. */
    created: [] as string[],
    /** Usernames and emails of other students. */
    taken: [] as string[],
    /** Per request ("PATCH /api/edit/"). */
    trouble: {} as Partial<Record<string, Trouble>>,
    /** The bodies of the edit requests. */
    edits: [] as Array<Record<string, unknown>>,
    /** Null: no answer. */
    answer(request: string, body: Record<string, unknown> = {}): Answer | null {
      const trouble = server.trouble[request];
      if (trouble === 'offline') return null;
      if (trouble === 'down') return { status: 503, body: { error: 'Cannot connect to service' } };
      const answer = answers[request]!(body);
      return trouble === 'lost' ? null : answer;
    },
  };
  const gone: Answer = { status: 401, body: { error: 'Token invalid or revoked' } };
  const student = { student_id: `student-of-${user.user_id}` };
  const answers: Record<string, (body: Record<string, unknown>) => Answer> = {
    'GET /api/me/': () => (server.deleted ? gone : { status: 200, body: { user, student } }),
    'POST /api/login/': (body) =>
      server.deleted || body.username !== user.username || body.password !== server.password
        ? { status: 401, body: { non_field_errors: ['Invalid username or password'] } }
        : { status: 200, body: { message: 'Login successful', token: 'not-for-use', user, student } },
    'POST /api/google-login/': (body) => {
      const { sub } = JSON.parse(atob(String(body.id_token).split('.')[1])) as { sub: string };
      const known = !server.deleted && sub === server.google;
      if (!known) server.created.push(sub);
      return { status: 200, body: { message: 'Login successful', token: 'not-for-use', user: known ? user : { ...user, user_id: `new-${sub}` }, student } };
    },
    'PATCH /api/edit/': (body) => {
      if (server.deleted) return gone;
      server.edits.push(body);
      if (server.taken.includes(String(body.username))) return { status: 400, body: { username: ['user with this username already exists.'] } };
      if (server.taken.includes(String(body.email))) return { status: 400, body: { non_field_errors: ['Email already exists'] } };
      for (const field of ['username', 'email', 'phone'] as const) if (field in body) Object.assign(user, { [field]: body[field] });
      if (body.password) server.password = String(body.password);
      const { user_id, username, email, phone } = user;
      return { status: 200, body: { message: 'Account updated successfully', user: { user_id, username, email, phone } } };
    },
    'DELETE /api/delete/': () => {
      if (server.deleted) return gone;
      server.deleted = true;
      return { status: 200, body: { message: 'Account deleted successfully', courses_deleted: false, deleted: true } };
    },
  };
  return server;
}
export type AccountServer = ReturnType<typeof accountServer>;
