import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { TEST_OTP } from '../../test/msw/handlers';
import { server } from '../../test/msw/server';
import { makeToken } from '../../test/fixtures';
import { renderApp } from '../../test/renderApp';
import { getPasswordReset, noteCodeRequest, RESET_COOLDOWN_MS, RESET_WINDOW_MS } from './passwordReset';
import { getSession } from './session';

const t = i18n.t.bind(i18n);
const EMAIL = 'sara@example.com';
const PASSWORD = 'blue-river-42';
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const code = (i: number) => input(`reset-code-${i}`);
const button = (name: string) => screen.getByRole('button', { name });
const title = (key: 'request' | 'choose') => screen.findByRole('heading', { name: t(`passwordReset.${key}.title`) });
/** After a step inside the app: the page has opened and its heading has the focus (RootLayout). Typing before that would lose it. */
const arrived = async (key: 'request' | 'choose') => {
  const heading = await title(key);
  await waitFor(() => expect(heading).toHaveFocus());
};
type User = ReturnType<typeof userEvent.setup>;

/** Every request for a code or a new password, in order. */
let sent: Array<[string, Record<string, unknown>]>;
beforeEach(() => {
  sent = [];
  // No answer from here: the usual handlers come next.
  server.use(
    http.post('*/api/:what/', async ({ request, params }) => {
      sent.push([String(params.what), (await request.clone().json()) as Record<string, unknown>]);
    }),
  );
});
const answer = (path: 'forgot-password' | 'reset-password', status: number, body: object) => server.use(http.post(`*/api/${path}/`, () => HttpResponse.json(body, { status })));

async function askForCode(user: User, email = EMAIL) {
  await user.type(input('forgot-email'), email);
  await user.click(button(t('passwordReset.request.submit')));
}

async function openReset() {
  noteCodeRequest(EMAIL);
  const user = userEvent.setup({ advanceTimers: (ms) => void (vi.isFakeTimers() && vi.advanceTimersByTime(ms)) });
  return { user, ...(await renderApp('/reset-password')) };
}

async function fill(user: User, { otp = TEST_OTP, password = PASSWORD, confirm = password }: { otp?: string; password?: string; confirm?: string } = {}) {
  await user.click(code(0));
  await user.paste(otp);
  await user.type(input('reset-password'), password);
  await user.type(input('reset-confirm'), confirm);
}
const save = (user: User) => user.click(button(t('passwordReset.choose.submit')));

describe('forgot password', () => {
  it('login → email → code and password → login, without logging in', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await user.click(screen.getByRole('link', { name: t('passwordReset.link') }));
    await arrived('request');
    await askForCode(user, ' Sara@Example.com ');
    await arrived('choose');
    expect(screen.getByText(EMAIL)).toBeInTheDocument();

    await user.click(code(0));
    await user.paste(TEST_OTP);
    // A full code goes on to the password, and sends nothing.
    expect(input('reset-password')).toHaveFocus();
    expect(sent.map(([what]) => what)).toEqual(['forgot-password']);
    await user.keyboard(PASSWORD);
    await user.type(input('reset-confirm'), PASSWORD);
    const stored = JSON.stringify({ ...sessionStorage, ...localStorage });
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(TEST_OTP);
    await save(user);

    expect(await screen.findByText(t('passwordReset.done'))).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(sent[1]).toEqual(['reset-password', { email: EMAIL, otp: TEST_OTP, new_password: PASSWORD, confirm_password: PASSWORD }]);
    expect(getSession()).toBeNull();
    expect(getPasswordReset()).toBeNull();
  });

  it('checks the email before it asks', async () => {
    const user = userEvent.setup();
    await renderApp('/forgot-password');
    await askForCode(user, 'sara@');
    expect(input('forgot-email')).toHaveFocus();
    expect(input('forgot-email')).toHaveAccessibleDescription(t('errors.emailInvalid'));
    expect(sent).toEqual([]);
  });

  it.each([
    [429, 'passwordReset.tooMany'],
    [503, 'errors.serviceUnavailable'],
  ] as const)('%i when asking for a code: says so and stays', async (status, key) => {
    const user = userEvent.setup();
    answer('forgot-password', status, { error: 'x' });
    const { router } = await renderApp('/forgot-password');
    await askForCode(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(t(key));
    expect(router.state.location.pathname).toBe('/forgot-password');
    expect(getPasswordReset()).toBeNull();
  });

  it('is for guests only', async () => {
    const { router } = await renderApp('/forgot-password', { token: makeToken() });
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});

describe('new password', () => {
  it('opened without an email: goes to ask for it', async () => {
    const { router } = await renderApp('/reset-password');
    await title('request');
    expect(router.state.location.pathname).toBe('/forgot-password');
  });

  it('a reload stays on the page, with the countdown', async () => {
    const { router, unmount } = await openReset();
    unmount();
    await renderApp('/reset-password');
    expect(router.state.location.pathname).toBe('/reset-password');
    expect(screen.getByText(EMAIL)).toBeInTheDocument();
    expect(screen.getByText(/30|29/)).toHaveTextContent(t('auth.verify.resendIn', { seconds: 30 }).replace(/30.*/, ''));
  });

  it('a wrong code: only the code is emptied', async () => {
    const { user } = await openReset();
    await fill(user, { otp: '111111' });
    await save(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('passwordReset.choose.codeWrong'));
    await waitFor(() => expect(code(0)).toHaveFocus());
    expect(code(0)).toHaveValue('');
    expect(code(0)).toHaveAccessibleDescription(t('passwordReset.choose.codeWrong'));
    expect(input('reset-password')).toHaveValue(PASSWORD);
    expect(input('reset-confirm')).toHaveValue(PASSWORD);
    // The right one then works.
    await user.paste(TEST_OTP);
    await save(user);
    expect(await screen.findByText(t('passwordReset.done'))).toBeInTheDocument();
  });

  it('a weak password: why, under the password, and the code stays', async () => {
    const { user } = await openReset();
    answer('reset-password', 400, { errors: ['This password is too common.', 'The password is too similar to the email.'] });
    await fill(user);
    await save(user);
    const why = `${t('passwordReset.weak.common')} ${t('passwordReset.weak.likeEmail')}`;
    await waitFor(() => expect(input('reset-password')).toHaveAccessibleDescription(`${why} ${t('passwordReset.choose.hint')}`));
    expect(input('reset-password')).toHaveFocus();
    expect([0, 1, 2, 3, 4, 5].map((i) => code(i).value).join('')).toBe(TEST_OTP);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('what is missing or does not fit is said before anything is sent', async () => {
    const { user } = await openReset();
    await fill(user, { otp: '12', password: '1234567', confirm: '7654321' });
    await save(user);
    expect(code(2)).toHaveFocus();
    expect(code(2)).toHaveAccessibleDescription(t('errors.otpRequired'));
    expect(screen.getByText(`${t('passwordReset.weak.short')} ${t('passwordReset.weak.numeric')}`)).toBeInTheDocument();
    expect(screen.getByText(t('errors.passwordsDontMatch'))).toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it.each([
    [429, 'passwordReset.tooMany'],
    [503, 'errors.serviceUnavailable'],
  ] as const)('%i when saving: all stays as it was typed', async (status, key) => {
    const { user } = await openReset();
    answer('reset-password', status, { error: 'x' });
    await fill(user);
    await save(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(t(key));
    expect(code(5)).toHaveValue(TEST_OTP[5]);
    expect(input('reset-password')).toHaveValue(PASSWORD);
  });
});

describe('another code', () => {
  const resend = () => screen.queryByRole('button', { name: t('auth.verify.resend') });
  /** Moves the clock, then lets the countdown tick once. */
  const wait = (ms: number) =>
    act(async () => {
      vi.setSystemTime(Date.now() + ms);
      await vi.advanceTimersByTimeAsync(250);
    });

  it('after 30 s, 3 in 15 minutes; the same email again does not start over', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, router } = await openReset();
    await fill(user, { otp: '123' });
    for (const count of [2, 3]) {
      expect(resend()).toBeNull();
      await wait(RESET_COOLDOWN_MS);
      await user.click(resend()!);
      await waitFor(() => expect(getPasswordReset()?.count).toBe(count));
      await waitFor(() => expect(code(0)).toHaveFocus());
    }
    expect(code(0)).toHaveValue('');
    expect(input('reset-password')).toHaveValue(PASSWORD);
    expect((await screen.findAllByText(t('passwordReset.choose.resent'))).length).toBeGreaterThan(0);

    const waiting = new RegExp(t('passwordReset.choose.wait', { time: '1[34]:\\d\\d' }));
    expect(resend()).toBeDisabled();
    expect(screen.getByText(waiting)).toBeInTheDocument();
    await wait(RESET_COOLDOWN_MS);
    expect(resend()).toBeDisabled();

    await user.click(screen.getByRole('link', { name: t('auth.verify.changeEmail') }));
    await arrived('request');
    await askForCode(user);
    await arrived('choose');
    expect(router.state.location.pathname).toBe('/reset-password');
    expect(resend()).toBeDisabled();

    await wait(RESET_WINDOW_MS);
    expect(resend()).toBeEnabled();
    expect(screen.queryByText(waiting)).toBeNull();
  });

  it('503: says so, and the code that is there stays', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = await openReset();
    await fill(user);
    await wait(RESET_COOLDOWN_MS);
    answer('forgot-password', 503, { error: 'Password reset service unavailable' });
    await user.click(resend()!);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.serviceUnavailable'));
    expect(code(0)).toHaveValue(TEST_OTP[0]);
    expect(getPasswordReset()?.count).toBe(1);
  });

  it('"a new code will arrive" does not follow to the login page', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = await openReset();
    await wait(RESET_COOLDOWN_MS);
    await user.click(resend()!);
    await waitFor(() => expect(code(0)).toHaveFocus());
    expect(await screen.findByText(t('passwordReset.choose.resent'))).toBeInTheDocument();
    await fill(user);
    await save(user);
    expect(await screen.findByText(t('passwordReset.done'))).toBeInTheDocument();
    expect(screen.queryByText(t('passwordReset.choose.resent'))).toBeNull();
  });

  it('each email has its own limit', () => {
    vi.useFakeTimers();
    noteCodeRequest(EMAIL);
    noteCodeRequest(EMAIL); // too early: the server ignores it, so it does not count
    expect(getPasswordReset()).toMatchObject({ email: EMAIL, count: 1 });
    noteCodeRequest('other@example.com');
    vi.advanceTimersByTime(RESET_COOLDOWN_MS);
    expect(noteCodeRequest(EMAIL.toUpperCase())).toMatchObject({ email: EMAIL, count: 2 });
  });
});
