import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { request } from '../../shared/api/client';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { getSession } from './session';

const t = i18n.t.bind(i18n);
const loginHeading = () => screen.findByRole('heading', { name: t('auth.login.title') });
const student = () => makeToken({ username: 'sara' });

describe('RequireAuth', () => {
  it('sends a logged-out visitor to /login without a return path from "/"', async () => {
    const { router } = await renderApp('/');
    await loginHeading();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('');
  });

  it('keeps the return path for deeper pages', async () => {
    const { router } = await renderApp('/admin?tab=users');
    await loginHeading();
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/admin?tab=users')}`);
  });

  it('shows a full-page loader (not the login page) while /api/me/ confirms the token', async () => {
    await renderApp('/', { token: student() });
    expect(screen.getByText(t('boot.loading'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t('auth.login.title') })).toBeNull();
    expect(await screen.findByRole('heading', { name: t('home.welcome', { username: 'sara' }) })).toBeInTheDocument();
  });

  it('/api/me/ 503: shows "service unavailable" and keeps the session', async () => {
    let fail = true;
    server.use(
      http.get('*/api/me/', ({ request: req }) =>
        fail
          ? HttpResponse.json({ error: 'Token validation service unavailable' }, { status: 503 })
          : HttpResponse.json({
              user: { user_id: 'user-1', username: 'sara', email: 's@x.io', phone: '', role: 'STUDENT', must_change_password: false },
              student: { student_id: req.headers.get('Authorization') ? 's-1' : '' },
            }),
      ),
    );
    await renderApp('/', { token: student() });
    expect(await screen.findByRole('heading', { name: t('boot.unavailableTitle') })).toBeInTheDocument();
    expect(getSession()).not.toBeNull();

    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('heading', { name: t('home.welcome', { username: 'sara' }) })).toBeInTheDocument();
  });

  it('/api/me/ 401: logs out once, one toast, back to /login', async () => {
    server.use(http.get('*/api/me/', () => HttpResponse.json({ error: 'Token invalid or revoked' }, { status: 401 })));
    const { router } = await renderApp('/', { token: student() });
    await loginHeading();
    expect(getSession()).toBeNull();
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getAllByText(t('auth.sessionExpired'))).toHaveLength(1);
  });

  it('5 parallel 401s: one logout, one toast, one redirect with the return path', async () => {
    server.use(http.get('*/api/data/', () => HttpResponse.json({ error: 'Token expired' }, { status: 401 })));
    const { router } = await renderApp('/admin', { token: makeToken({ role: 'ADMIN', username: 'boss' }) });
    await screen.findByRole('heading', { name: t('admin.students') });

    await Promise.allSettled(Array.from({ length: 5 }, () => request('/api/data/')));
    await loginHeading();
    expect(screen.getAllByText(t('auth.sessionExpired'))).toHaveLength(1);
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/admin/students')}`);
  });

  it('manual logout: no toast and no return path', async () => {
    const { router } = await renderApp('/admin', { token: makeToken({ role: 'ADMIN', username: 'boss' }) });
    await screen.findByRole('heading', { name: t('admin.students') });
    await userEvent.setup().click(screen.getByRole('button', { name: t('auth.logout') }));
    await loginHeading();
    expect(router.state.location.search).toBe('');
    expect(screen.queryByText(t('auth.sessionExpired'))).toBeNull();
  });
});

describe('role routing', () => {
  it.each(['ADMIN', 'MAIN_ADMIN'] as const)('%s at "/" goes to the admin panel', async (role) => {
    const { router } = await renderApp('/', { token: makeToken({ role, username: 'boss' }) });
    expect(await screen.findByRole('heading', { name: t('admin.students') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/students');
  });

  it('a student at /admin goes home', async () => {
    const { router } = await renderApp('/admin', { token: student() });
    expect(await screen.findByRole('heading', { name: t('home.welcome', { username: 'sara' }) })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('role comes from /api/me/, not the token', async () => {
    // Token says ADMIN, the server says STUDENT (e.g. demoted): the server wins.
    server.use(
      http.get('*/api/me/', () =>
        HttpResponse.json({
          user: { user_id: 'user-1', username: 'sara', email: 's@x.io', phone: '', role: 'STUDENT', must_change_password: false },
          student: { student_id: 's-1' },
        }),
      ),
    );
    await renderApp('/admin', { token: makeToken({ role: 'ADMIN', username: 'sara' }) });
    expect(await screen.findByRole('heading', { name: t('home.welcome', { username: 'sara' }) })).toBeInTheDocument();
  });
});

describe('RequireGuest', () => {
  it('a logged-in user on /login goes home', async () => {
    const { router } = await renderApp('/login', { token: student() });
    await screen.findByRole('heading', { name: t('home.welcome', { username: 'sara' }) });
    expect(router.state.location.pathname).toBe('/');
  });

  it('follows a safe ?next and ignores an unsafe one', async () => {
    const first = await renderApp('/signup?next=%2Fadmin', { token: makeToken({ role: 'ADMIN', username: 'boss' }) });
    await screen.findByRole('heading', { name: t('admin.students') });
    expect(first.router.state.location.pathname).toBe('/admin/students');
    first.unmount();

    const second = await renderApp('/login?next=%2F%2Fevil.example', { token: student() });
    await waitFor(() => expect(second.router.state.location.pathname).toBe('/'));
  });
});
