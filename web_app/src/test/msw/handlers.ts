import { HttpResponse, http } from 'msw/http';
import { decodeToken } from '../../features/auth/session/jwt';
import { makeMe, makeToken, makeUser } from '../fixtures';

// Happy-path gateway responses, shaped like Account_User_service/account/views.py.
// Tests override single endpoints with server.use(...).

export const TEST_OTP = '482915';
export const ADMIN_LOGIN = { username: 'admin', password: 'admin-pass' };
export const STUDENT_LOGIN = { username: 'sara', password: 'secret1' };

export const handlers = [
  // No quizzes yet (lecture and course pages ask); quizzes.ts has a whole Quiz service.
  http.get('*/api/quiz/mine/', () => HttpResponse.json({ success: true, message: 'ok', data: { count: 0, page: 1, page_size: 20, quizzes: [] } })),
  http.get('*/api/quiz/attempts/in-progress/', () => HttpResponse.json({ success: true, message: 'ok', data: [] })),
  // The first page of the admin panel (adminServer.ts has a whole service).
  http.get('*/api/admin/students/', () => HttpResponse.json({ count: 0, next: null, previous: null, results: [] })),
  // The home page asks for these too.
  http.get('*/api/quiz/progress/', () => HttpResponse.json({ success: true, message: 'ok', data: { overview: { total_attempts: 0, unique_quizzes_completed: 0, average_score: 0 }, score_trend: [], lecture_performance: [], difficulty_progression: [] } })),
  http.get('*/api/study-plans/', () => HttpResponse.json({ count: 0, plans: [] })),
  http.get('*/stt/jobs/', () => HttpResponse.json({ jobs: [] })),
  // The bell asks on every page.
  http.get('*/api/notifications/user-notifications/', () => HttpResponse.json([])),
  http.post('*/api/login/', async ({ request }) => {
    const body = (await request.json()) as { username?: string; password?: string };
    if (body.username === ADMIN_LOGIN.username && body.password === ADMIN_LOGIN.password) {
      const user = makeUser({ user_id: 'admin-1', username: 'admin', role: 'ADMIN' });
      return HttpResponse.json({
        message: 'Login successful',
        token: makeToken({ userId: 'admin-1', username: 'admin', role: 'ADMIN' }),
        user,
        student: null,
      });
    }
    if (body.password === STUDENT_LOGIN.password && body.username) {
      const user = makeUser({ username: body.username });
      return HttpResponse.json({
        message: 'Login successful',
        token: makeToken({ username: body.username }),
        user,
        student: { student_id: 'student-of-user-1' },
      });
    }
    return HttpResponse.json({ non_field_errors: ['Invalid username or password'] }, { status: 401 });
  }),

  http.get('*/api/me/', ({ request }) => {
    const token = request.headers.get('Authorization')?.replace(/^Bearer /, '');
    const claims = token ? decodeToken(token) : null;
    if (!claims) return HttpResponse.json({ error: 'No authorization header' }, { status: 401 });
    return HttpResponse.json(makeMe({ user_id: claims.userId, username: claims.username, role: claims.role }));
  }),

  http.post('*/api/signup/', async ({ request }) => {
    const body = (await request.json()) as { email: string };
    return HttpResponse.json({ message: 'OTP sent successfully', email: body.email });
  }),

  http.post('*/api/verify-otp/', async ({ request }) => {
    const body = (await request.json()) as { email: string; otp: string };
    if (body.otp !== TEST_OTP) return HttpResponse.json({ error: 'Invalid OTP' }, { status: 400 });
    return HttpResponse.json(
      {
        message: 'Account created successfully',
        user: { user_id: 'user-1', username: 'sara', email: body.email },
        student: { student_id: 'student-of-user-1' },
      },
      { status: 201 },
    );
  }),

  http.post('*/api/resend-otp/', async ({ request }) => {
    const body = (await request.json()) as { email: string };
    return HttpResponse.json({ message: 'OTP resent successfully', email: body.email });
  }),

  http.post('*/api/forgot-password/', () =>
    HttpResponse.json({ message: 'If an eligible student account exists, a password reset code will be sent.' }, { status: 202 }),
  ),

  http.post('*/api/reset-password/', async ({ request }) => {
    const body = (await request.json()) as { otp: string };
    if (body.otp !== TEST_OTP) return HttpResponse.json({ error: 'Invalid or expired password reset code' }, { status: 400 });
    return HttpResponse.json({ message: 'Password reset successfully' });
  }),
];
