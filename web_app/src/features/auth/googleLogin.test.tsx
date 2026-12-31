import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { makeToken, makeUser } from '../../test/fixtures';
import { STUDENT_LOGIN } from '../../test/msw/handlers';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import type { GoogleId } from './googleScript';
import { getSession } from './session';

vi.mock('@testing-library/react', async (original) => {
  const library = await original<typeof import('@testing-library/react')>();
  return { ...library, render: (ui: React.ReactNode) => library.render(<StrictMode>{ui}</StrictMode>) }; // as `npm run dev`
});

const t = i18n.t.bind(i18n);
const CREDENTIAL = 'google-credential-xyz';
const script = () => document.querySelector<HTMLScriptElement>('script[src^="https://accounts.google.com/gsi/client"]');
const googleButton = () => screen.findByRole('button', { name: 'Google' });

/** Google's library: its button hands over the credential when it is pressed. */
function fakeGoogle() {
  let callback: Parameters<GoogleId['initialize']>[0]['callback'] = () => {};
  const id = {
    initialize: vi.fn<GoogleId['initialize']>((options) => void (callback = options.callback)),
    renderButton: vi.fn<GoogleId['renderButton']>((parent) => {
      const button = document.createElement('button');
      button.textContent = 'Google';
      button.onclick = () => callback({ credential: CREDENTIAL });
      parent.append(button);
    }),
  };
  return id;
}
let google: ReturnType<typeof fakeGoogle>;
const arrive = () => (window.google = { accounts: { id: google } });

function answer(status = 200, body?: object) {
  const seen: unknown[] = [];
  server.use(
    http.post('*/api/google-login/', async ({ request }) => {
      seen.push(await request.json());
      const user = makeUser();
      return HttpResponse.json(body ?? { message: 'Login successful', token: makeToken(), user, student: { student_id: 'student-of-user-1' } }, { status });
    }),
  );
  return seen;
}

beforeEach(() => {
  google = fakeGoogle();
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client-1');
  document.documentElement.setAttribute('data-theme', 'light'); // the test before may have left it dark
});
afterEach(() => {
  delete window.google;
  script()?.dispatchEvent(new Event('error')); // a load left waiting is forgotten
  vi.unstubAllEnvs();
});

it.each(['/login', '/signup'])('%s without a client ID: no button, no divider, no script', async (path) => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
  await renderApp(path);
  expect(screen.queryByText(t('auth.google.or'))).toBeNull();
  expect(script()).toBeNull();
});

describe.each(['/login', '/signup'])('%s', (path) => {
  it('logs in, seeds /me and goes home; the credential is kept nowhere', async () => {
    arrive();
    const seen = answer();
    const { router, queryClient } = await renderApp(path);
    await userEvent.click(await googleButton());
    await screen.findByRole('heading', { name: t('home.welcome', { username: 'sara' }) });
    expect(router.state.location.pathname).toBe('/');
    expect(getSession()?.claims.username).toBe('sara');
    expect(seen).toEqual([{ id_token: CREDENTIAL }]);
    const kept = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, queryClient.getMutationCache().getAll().map((m) => m.state)]);
    expect(kept).not.toContain(CREDENTIAL);
  });

  it('goes to next', async () => {
    arrive();
    answer();
    const { router } = await renderApp(`${path}?next=${encodeURIComponent('/courses')}`);
    await userEvent.click(await googleButton());
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses'));
  });

  it('draws one official button, again in the other language and theme', async () => {
    arrive();
    await renderApp(path);
    await googleButton(); // findByRole: exactly one, also in StrictMode
    expect(google.initialize).toHaveBeenCalledTimes(1);
    expect(google.initialize.mock.calls[0][0]).toMatchObject({ client_id: 'client-1', auto_select: false });
    expect(google.renderButton).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ text: 'continue_with', size: 'large', logo_alignment: 'center', locale: 'ar', theme: 'outline' }));
    act(() => setPreferences({ lang: 'en', theme: 'dark' }));
    await waitFor(() => expect(google.renderButton).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ locale: 'en', theme: 'outline_dark' })));
    await googleButton();
    expect(google.initialize).toHaveBeenCalledTimes(1);
  });

  it('busy: says so, one request, and the form waits', async () => {
    arrive();
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls: string[] = [];
    const wait = (name: string) => async () => {
      calls.push(name);
      await gate;
      return HttpResponse.json({ error: 'Account conflict. Please try again' }, { status: 409 });
    };
    server.use(http.post('*/api/google-login/', wait('google')), http.post('*/api/login/', wait('login')), http.post('*/api/signup/', wait('signup')));
    await renderApp(path);
    const button = await googleButton();
    act(() => {
      button.click();
      button.click();
    });
    expect(await screen.findByText(t('auth.verify.signingIn'))).toBeInTheDocument();
    const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.form!);
    act(() => button.click());
    await act(async () => release());
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.googleFailed'));
    expect(calls).toEqual(['google']);
    expect(submit).toBeEnabled();
  });
});

it('the form is being sent: Google waits', async () => {
  arrive();
  const seen = answer();
  server.use(http.post('*/api/login/', () => new Promise<never>(() => {})));
  const user = userEvent.setup();
  await renderApp('/login');
  await user.type(document.getElementById('login-username')!, 'sara');
  await user.type(document.getElementById('login-password')!, STUDENT_LOGIN.password);
  await user.click(document.querySelector('button[type=submit]')!);
  await waitFor(() => expect(document.querySelector('button[type=submit]')).toBeDisabled());
  act(() => screen.getByText('Google').click());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(seen).toEqual([]);
});

it.each([
  [400, 'Google ID token is required', 'errors.googleFailed'],
  [401, 'Invalid Google ID token', 'errors.googleFailed'],
  [401, 'Invalid Google identity', 'errors.googleFailed'],
  [401, 'Invalid Google email', 'errors.googleFailed'],
  [401, 'Something new', 'errors.googleFailed'],
  [401, 'Account is deactivated', 'errors.accountDeactivated'],
  [403, 'Unsupported Google account', 'errors.googleUnsupported'],
  [403, 'Google login is only available for students', 'errors.googleStudentsOnly'],
  [409, 'Account is linked to another Google identity', 'errors.googleOtherAccount'],
  [409, 'Student profile not found', 'errors.accountProblem'],
  [409, 'Account conflict. Please try again', 'errors.googleFailed'],
  [503, 'Google login is not configured', 'errors.googleUnavailable'],
  [503, 'Google verification unavailable', 'errors.googleUnavailable'],
] as const)('%i %s → %s', async (status, error, key) => {
  arrive();
  answer(status, { error });
  const { router } = await renderApp('/login');
  await userEvent.click(await googleButton());
  expect(await screen.findByRole('alert')).toHaveTextContent(t(key));
  expect(router.state.location.pathname).toBe('/login');
  expect(getSession()).toBeNull();
  await googleButton(); // ready for another try
});

it('keeps the button on screen until the new one has its frame: never two, never none', async () => {
  arrive();
  await renderApp('/login');
  const old = await googleButton();
  const draw = google.renderButton.getMockImplementation()!;
  google.renderButton.mockImplementation((parent, options) => {
    draw(parent, options);
    const frame = document.createElement('iframe');
    Object.defineProperty(frame, 'offsetHeight', { value: 44 });
    parent.append(frame);
  });
  vi.useFakeTimers();
  act(() => setPreferences({ lang: 'en' }));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(old).toBeInTheDocument();
  const waiting = document.querySelector('.scheme-light')!.lastElementChild!;
  expect(waiting).not.toContainElement(old);
  expect(waiting).toHaveStyle({ opacity: '0' });
  expect(waiting).toHaveProperty('inert', true);
  document.querySelector('.scheme-light iframe')!.dispatchEvent(new Event('load'));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(old).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Google' })).toHaveLength(1);
});

it('a frame that does not come: the first button shows after 1.5 s without it', async () => {
  arrive();
  const draw = google.renderButton.getMockImplementation()!;
  google.renderButton.mockImplementation((parent, options) => {
    draw(parent, options);
    parent.append(document.createElement('iframe'));
  });
  await renderApp('/login');
  const button = await screen.findByText('Google');
  expect(button.parentElement).toHaveProperty('inert', true);
  await waitFor(() => expect(button.parentElement).toHaveProperty('inert', false));
  expect(button.parentElement).not.toHaveStyle({ opacity: '0' });
});

describe('the script', () => {
  it('fails: a short message, the form still works, and trying again brings the button', async () => {
    await renderApp('/login');
    expect(document.querySelectorAll('script[src*="accounts.google.com"]')).toHaveLength(1);
    expect(script()!.src).toMatch(/\?hl=ar$/);
    act(() => void script()!.dispatchEvent(new Event('error')));
    expect(await screen.findByText(t('auth.google.notLoaded'))).toBeInTheDocument();
    expect(document.querySelector('button[type=submit]')).toBeEnabled();
    expect(script()).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: t('common.retry') }));
    arrive();
    act(() => void script()!.dispatchEvent(new Event('load')));
    // Arabic script, Arabic direction, also in English: otherwise Google's first drawing has the logo on the text.
    expect((await googleButton()).parentElement).toHaveAttribute('dir', 'rtl');
    act(() => setPreferences({ lang: 'en' }));
    expect((await googleButton()).parentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.queryByText(i18n.t('auth.google.notLoaded'))).toBeNull();
  });

  it('is too slow: the same message after 10 s', async () => {
    await renderApp('/login');
    act(() => void script()!.dispatchEvent(new Event('error')));
    const retry = await screen.findByRole('button', { name: t('common.retry') });
    vi.useFakeTimers();
    act(() => retry.click());
    expect(script()).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(9_900));
    expect(retry).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(retry).toBeEnabled();
    expect(script()).toBeNull();
  });
});
