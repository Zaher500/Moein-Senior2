import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { getSession } from './session';
import { getPendingSignup, savePendingSignup } from './pendingSignup';
import { ADMIN_LOGIN, STUDENT_LOGIN, TEST_OTP } from '../../test/msw/handlers';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';

const t = i18n.t.bind(i18n);
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const otpBox = (i: number) => input(`otp-${i}`);
const homeHeading = (username: string) => screen.findByRole('heading', { name: t('home.welcome', { username }) });

async function fillSignup(
  user: ReturnType<typeof userEvent.setup>,
  {
    username = 'sara',
    email = 'sara@example.com',
    phone = '',
    password = STUDENT_LOGIN.password,
    confirm = undefined as string | undefined,
  } = {},
) {
  confirm ??= password;
  await user.type(input('signup-username'), username);
  await user.type(input('signup-email'), email);
  if (phone) await user.type(input('signup-phone'), phone);
  await user.type(input('signup-password'), password);
  await user.type(input('signup-confirm'), confirm);
  await user.click(screen.getByRole('button', { name: t('auth.signup.submit') }));
}

function seedPending(overrides: Partial<{ email: string; username: string; resendAvailableAt: number }> = {}) {
  savePendingSignup({ email: 'sara@example.com', username: 'sara', resendAvailableAt: Date.now() + 30_000, ...overrides });
}

describe('sign up → OTP → auto-login', () => {
  it('creates the account and lands on home, logged in', async () => {
    const user = userEvent.setup();
    let signupBody: Record<string, unknown> | undefined;
    server.use(
      http.post('*/api/signup/', async ({ request }) => {
        signupBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ message: 'OTP sent successfully', email: signupBody.email });
      }),
    );
    const { router } = await renderApp('/signup');
    await fillSignup(user);

    await screen.findByRole('heading', { name: t('auth.verify.title') });
    expect(router.state.location.pathname).toBe('/verify-email');
    expect(signupBody).toEqual({
      username: 'sara',
      email: 'sara@example.com',
      phone: '', // always sent: a missing key is a backend 500
      password: STUDENT_LOGIN.password,
      password_confirm: STUDENT_LOGIN.password,
    });
    // The password is never stored.
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(STUDENT_LOGIN.password);
    expect(screen.getByText(t('auth.verify.resendIn', { seconds: 30 }))).toBeInTheDocument();

    await user.click(otpBox(0));
    await user.paste(TEST_OTP);

    await homeHeading('sara');
    expect(router.state.location.pathname).toBe('/');
    expect(getSession()?.claims.username).toBe('sara');
    expect(getPendingSignup()).toBeNull();
  });

  it('converts Arabic digits in the phone number', async () => {
    const user = userEvent.setup();
    let phone: unknown;
    server.use(
      http.post('*/api/signup/', async ({ request }) => {
        const body = (await request.json()) as { phone: string; email: string };
        phone = body.phone;
        return HttpResponse.json({ message: 'OTP sent successfully', email: body.email });
      }),
    );
    await renderApp('/signup');
    await fillSignup(user, { phone: '٠٩٤٤ ١٢٣' });
    await screen.findByRole('heading', { name: t('auth.verify.title') });
    expect(phone).toBe('0944123');
  });
});

describe('sign-up errors', () => {
  it('client validation mirrors the backend and focuses the first invalid field', async () => {
    const user = userEvent.setup();
    await renderApp('/signup');
    await user.type(input('signup-username'), 'sara');
    await user.type(input('signup-email'), 'not-an-email');
    await user.type(input('signup-phone'), '01234567890');
    await user.type(input('signup-password'), '12345');
    await user.type(input('signup-confirm'), '54321');
    await user.click(screen.getByRole('button', { name: t('auth.signup.submit') }));

    expect(input('signup-email')).toHaveFocus();
    expect(input('signup-email')).toHaveAccessibleDescription(t('errors.emailInvalid'));
    expect(input('signup-phone')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(t('errors.tooShort', { min: 6 }))).toBeInTheDocument();
    expect(screen.getByText(t('errors.passwordsDontMatch'))).toBeInTheDocument();
  });

  it('duplicate username and email go on their fields, not in a banner', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/signup/', () =>
        HttpResponse.json(
          { username: ['user with this username already exists.'], email: ['user with this email already exists.'] },
          { status: 400 },
        ),
      ),
    );
    await renderApp('/signup');
    await fillSignup(user);

    await waitFor(() => expect(input('signup-username')).toHaveAccessibleDescription(t('errors.usernameTaken')));
    expect(input('signup-email')).toHaveAccessibleDescription(t('errors.emailTaken'));
    expect(input('signup-username')).toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // Verbatim live bodies (2026-12-17): Account reports one duplicate field per response.
  it.each([
    ['username', { username: ['user with this username already exists.'] }, 'errors.usernameTaken'],
    ['email', { email: ['user with this email already exists.'] }, 'errors.emailTaken'],
  ] as const)('live shape: duplicate %s only', async (field, body, key) => {
    const user = userEvent.setup();
    server.use(http.post('*/api/signup/', () => HttpResponse.json(body, { status: 400 })));
    const { router } = await renderApp('/signup');
    await fillSignup(user);

    await waitFor(() => expect(input(`signup-${field}`)).toHaveAccessibleDescription(t(key)));
    expect(input(`signup-${field}`)).toHaveFocus();
    const other = field === 'username' ? 'email' : 'username';
    expect(input(`signup-${other}`)).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(router.state.location.pathname).toBe('/signup');
  });

  // The exact text users see for the live bodies, in both languages: never raw backend English,
  // never the generic message.
  it.each([
    ['ar', 'username', 'user with this username already exists.', 'اسم المستخدم مسجّل مسبقاً.'],
    ['ar', 'email', 'user with this email already exists.', 'البريد الإلكتروني مستخدم بالفعل.'],
    ['en', 'username', 'user with this username already exists.', 'This username is already taken.'],
    ['en', 'email', 'user with this email already exists.', 'This email is already registered.'],
  ] as const)('%s: duplicate %s shows the mapped text', async (lang, field, message, shown) => {
    setPreferences({ lang });
    const user = userEvent.setup();
    server.use(http.post('*/api/signup/', () => HttpResponse.json({ [field]: [message] }, { status: 400 })));
    await renderApp('/signup');
    await fillSignup(user);

    const error = await screen.findByText(shown);
    expect(error).toHaveAttribute('id', `signup-${field}-error`);
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.queryByText(i18n.t('errors.fieldInvalid'))).toBeNull();
    expect(screen.queryByText(i18n.t('errors.badRequest'))).toBeNull();
  });

  it('non_field_errors go to the banner', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/signup/', () => HttpResponse.json({ non_field_errors: ["Passwords don't match"] }, { status: 400 })),
    );
    await renderApp('/signup');
    await fillSignup(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.passwordsDontMatch'));
  });

  it('an unknown backend message shows a generic text, never the raw English', async () => {
    const user = userEvent.setup();
    server.use(http.post('*/api/signup/', () => HttpResponse.json({ error: 'Kaboom in serializer' }, { status: 500 })));
    await renderApp('/signup');
    await fillSignup(user);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('errors.server'));
    expect(alert).not.toHaveTextContent('Kaboom');
  });
});

describe('OTP errors', () => {
  async function enterCode(user: ReturnType<typeof userEvent.setup>, code = '111111') {
    await user.click(otpBox(0));
    await user.paste(code);
  }

  function verifyFails(status: number, body: object) {
    server.use(http.post('*/api/verify-otp/', () => HttpResponse.json(body, { status })));
  }

  it('invalid code: clears the boxes, refocuses, links the error', async () => {
    const user = userEvent.setup();
    seedPending();
    await renderApp('/verify-email');
    await enterCode(user);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('errors.otpInvalid'));
    expect(otpBox(0)).toHaveValue('');
    expect(otpBox(0)).toHaveFocus();
    expect(otpBox(0)).toHaveAttribute('aria-describedby', 'otp-error');
    expect(screen.getByRole('button', { name: t('auth.verify.submit') })).toBeEnabled();
  });

  it.each([
    ['expired', 'OTP expired. Please request a new one', 'errors.otpExpired'],
    ['too many attempts', 'Too many attempts. Please request a new OTP', 'errors.otpTooManyAttempts'],
  ] as const)('%s: locks the form until a new code is requested', async (_label, message, key) => {
    const user = userEvent.setup();
    verifyFails(400, { error: message });
    seedPending({ resendAvailableAt: 0 });
    await renderApp('/verify-email');
    await enterCode(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(t(key));
    expect(otpBox(0)).toBeDisabled();
    expect(screen.getByRole('button', { name: t('auth.verify.submit') })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: t('auth.verify.resend') }));
    await waitFor(() => expect(otpBox(0)).toBeEnabled());
    await waitFor(() => expect(otpBox(0)).toHaveFocus());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await screen.findByText(t('auth.verify.resent'))).toBeInTheDocument();
  });

  it('404 no pending registration: back to sign up', async () => {
    const user = userEvent.setup();
    verifyFails(404, { error: 'No pending registration found' });
    seedPending();
    const { router } = await renderApp('/verify-email');
    await enterCode(user);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('errors.noPendingRegistration'));
    await user.click(within(alert).getByRole('button', { name: t('auth.verify.backToSignup') }));
    await screen.findByRole('heading', { name: t('auth.signup.title') });
    expect(router.state.location.pathname).toBe('/signup');
    expect(getPendingSignup()).toBeNull();
  });

  it('username taken meanwhile (verify 400 field error): back to sign up', async () => {
    const user = userEvent.setup();
    verifyFails(400, { username: ['user with this username already exists.'] });
    seedPending();
    await renderApp('/verify-email');
    await enterCode(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.usernameTaken'));
  });
});

describe('resend', () => {
  it('a 429 adopts the server retry_after countdown', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/resend-otp/', () =>
        HttpResponse.json({ error: 'Please wait before requesting another OTP', retry_after: 17 }, { status: 429 }),
      ),
    );
    seedPending({ resendAvailableAt: 0 });
    await renderApp('/verify-email');
    await user.click(screen.getByRole('button', { name: t('auth.verify.resend') }));
    expect(await screen.findByText(t('auth.verify.resendIn', { seconds: 17 }))).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(t('errors.otpResendTooSoon'));
    expect(screen.queryByRole('button', { name: t('auth.verify.resend') })).toBeNull();
    expect(getPendingSignup()?.resendAvailableAt).toBeGreaterThan(Date.now() + 15_000);
  });

  it('the button comes back when the countdown ends', async () => {
    seedPending({ resendAvailableAt: Date.now() + 1_800 }); // shows 2 s even with the 250 ms tick rounding
    await renderApp('/verify-email');
    expect(screen.getByText(t('auth.verify.resendIn', { seconds: 2 }))).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: t('auth.verify.resend') }, { timeout: 3_000 }),
    ).toBeInTheDocument();
  });
});

describe('reload on the OTP page', () => {
  it('stays on the OTP page, then logs in by hand with the username prefilled', async () => {
    const user = userEvent.setup();
    // A reload keeps sessionStorage but loses the in-memory password.
    seedPending({ username: 'sara' });
    const { router } = await renderApp('/verify-email');
    expect(screen.getByRole('heading', { name: t('auth.verify.title') })).toBeInTheDocument();
    expect(screen.getByText('sara@example.com')).toBeInTheDocument();

    await user.click(otpBox(0));
    await user.paste(TEST_OTP);

    await screen.findByRole('heading', { name: t('auth.login.title') });
    expect(router.state.location.pathname).toBe('/login');
    expect(input('login-username')).toHaveValue('sara');
    expect(screen.getByText(t('auth.login.verified'))).toBeInTheDocument();
    expect(getSession()).toBeNull();
  });

  it('without a pending sign-up, /verify-email goes to /signup', async () => {
    const { router } = await renderApp('/verify-email');
    await screen.findByRole('heading', { name: t('auth.signup.title') });
    expect(router.state.location.pathname).toBe('/signup');
  });
});

describe('login', () => {
  async function logIn(user: ReturnType<typeof userEvent.setup>, username: string, password: string) {
    if (username) await user.type(input('login-username'), username);
    if (password) await user.type(input('login-password'), password);
    await user.click(screen.getByRole('button', { name: t('auth.login.submit') }));
  }

  it('wrong password: a form banner, the session stays empty', async () => {
    const user = userEvent.setup();
    await renderApp('/login');
    await logIn(user, 'sara', 'wrong-pass');
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.invalidCredentials'));
    expect(getSession()).toBeNull();
    expect(screen.queryByText(t('auth.sessionExpired'))).toBeNull();
  });

  it('deactivated account', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/login/', () => HttpResponse.json({ non_field_errors: ['Account is deactivated'] }, { status: 401 })),
    );
    await renderApp('/login');
    await logIn(user, 'sara', 'secret1');
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.accountDeactivated'));
  });

  it('empty fields are caught before any request', async () => {
    const user = userEvent.setup();
    let called = false;
    server.use(
      http.post('*/api/login/', () => {
        called = true;
        return HttpResponse.json({});
      }),
    );
    await renderApp('/login');
    await logIn(user, '', '');
    expect(input('login-username')).toHaveFocus();
    expect(input('login-username')).toHaveAccessibleDescription(t('errors.required'));
    expect(called).toBe(false);
  });

  it('a network failure shows the network message', async () => {
    const user = userEvent.setup();
    server.use(http.post('*/api/login/', () => HttpResponse.error()));
    await renderApp('/login');
    await logIn(user, 'sara', 'secret1');
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.network'));
  });

  it('goes to ?next after login', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login?next=%2Fadmin%2Fstudents%3Fq%3Dsara');
    await logIn(user, ADMIN_LOGIN.username, ADMIN_LOGIN.password);
    await screen.findByRole('heading', { name: t('admin.students') });
    expect(router.state.location.pathname).toBe('/admin/students');
    expect(router.state.location.search).toBe('?q=sara');
  });

  it('an admin lands on the students of the admin panel', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await logIn(user, ADMIN_LOGIN.username, ADMIN_LOGIN.password);
    expect(await screen.findByRole('heading', { name: t('admin.students') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/students');
  });

  it('a student lands home', async () => {
    const user = userEvent.setup();
    await renderApp('/login');
    await logIn(user, STUDENT_LOGIN.username, STUDENT_LOGIN.password);
    await homeHeading('sara');
    expect(screen.queryByText(t('boot.loading'))).toBeNull();
  });
});
