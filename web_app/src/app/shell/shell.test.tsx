import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { getSession } from '../../features/auth/session';
import { makeToken } from '../../test/fixtures';
import { renderApp } from '../../test/renderApp';
import { PREFS_KEY } from '../../theme/preferences';
import { AppErrorBoundary, RouteErrorPage } from '../errors/ErrorPage';
import type { TitleKey } from '../routeMeta';
import { MAIN_NAV } from './navItems';

const t = i18n.t.bind(i18n);
const student = () => makeToken({ username: 'sara' });
const pageHeading = (key: TitleKey) => screen.findByRole('heading', { level: 1, name: t(key) });

async function renderShell(path = '/') {
  const result = await renderApp(path, { token: student() });
  await screen.findByRole('navigation', { name: t('nav.label') });
  return result;
}

describe('app shell', () => {
  it('lists every section, marks the current one, and has one h1 (the page title)', async () => {
    await renderShell('/');
    const nav = screen.getByRole('navigation', { name: t('nav.label') });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([...MAIN_NAV.map((item) => t(item.titleKey)), t('nav.settings')]);
    expect(within(nav).getByRole('link', { name: t('nav.home') })).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(await pageHeading('nav.home')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`${t('nav.home')} | ${t('app.name')}`));
  });

  it('unbuilt sections share the "coming soon" page; focus moves to the new h1; title updates', async () => {
    const user = userEvent.setup();
    const { router } = await renderShell('/');
    const nav = screen.getByRole('navigation', { name: t('nav.label') });
    await user.click(within(nav).getByRole('link', { name: t('nav.transcription') }));

    const heading = await pageHeading('nav.transcription');
    expect(router.state.location.pathname).toBe('/transcription');
    expect(screen.getByRole('heading', { level: 2, name: t('comingSoon.title') })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: t('nav.transcription') })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: t('nav.home') })).not.toHaveAttribute('aria-current');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(document.title).toBe(`${t('nav.transcription')} | ${t('app.name')}`);
  });

  it('the skip link moves focus to the main content', async () => {
    const user = userEvent.setup();
    await renderShell('/');
    await user.click(screen.getByRole('link', { name: t('shell.skipToContent') }));
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('admins are sent from the student shell to /admin', async () => {
    const { router } = await renderApp('/settings', { token: makeToken({ role: 'ADMIN', username: 'boss' }) });
    expect(await screen.findByRole('heading', { name: t('admin.title') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin');
  });
});

describe('navigation drawer', () => {
  const toggle = () => screen.getByRole('button', { name: t('shell.openMenu') });

  it('opens as a modal dialog, traps focus, makes the page inert, and Escape returns focus', async () => {
    const user = userEvent.setup();
    await renderShell('/');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle());

    const dialog = screen.getByRole('dialog', { name: t('nav.label') });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(toggle()).toHaveAttribute('aria-controls', dialog.id);
    expect(screen.getByRole('banner').parentElement).toHaveAttribute('inert');
    // Focus starts on the current page's link.
    expect(within(dialog).getByRole('link', { name: t('nav.home') })).toHaveFocus();

    // Tab from the last control wraps to the first, Shift+Tab from the first to the last.
    const logout = within(dialog).getByRole('button', { name: t('auth.logout') });
    const close = within(dialog).getByRole('button', { name: t('shell.closeMenu') });
    logout.focus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(logout).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toggle()).toHaveFocus();
    expect(screen.getByRole('banner').parentElement).not.toHaveAttribute('inert');
  });

  it('the close button returns focus too; choosing a page closes it and focuses the new h1', async () => {
    const user = userEvent.setup();
    await renderShell('/');
    await user.click(toggle());
    await user.click(screen.getByRole('button', { name: t('shell.closeMenu') }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toggle()).toHaveFocus();

    await user.click(toggle());
    await user.click(within(screen.getByRole('dialog')).getByRole('link', { name: t('nav.transcription') }));
    const heading = await pageHeading('nav.transcription');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

describe('account menu', () => {
  const menuButton = () => screen.getByRole('button', { name: `sara ${t('shell.accountMenu')}` });

  it('shows the user, Settings and Log out; Escape closes and returns focus', async () => {
    const user = userEvent.setup();
    await renderShell('/');
    await user.click(menuButton());
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(menuButton().getAttribute('aria-controls')!)!;
    expect(within(panel).getByText('sara')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: t('nav.settings') })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: t('auth.logout') })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton()).toHaveFocus();
  });

  it('Settings goes to /settings; Log out ends the session', async () => {
    const user = userEvent.setup();
    const { router } = await renderShell('/');
    await user.click(menuButton());
    const panel = document.getElementById(menuButton().getAttribute('aria-controls')!)!;
    await user.click(within(panel).getByRole('link', { name: t('nav.settings') }));
    await pageHeading('nav.settings');
    expect(router.state.location.pathname).toBe('/settings');

    await user.click(menuButton());
    await user.click(within(document.getElementById(menuButton().getAttribute('aria-controls')!)!).getByRole('button', { name: t('auth.logout') }));
    await screen.findByRole('heading', { name: t('auth.login.title') });
    expect(getSession()).toBeNull();
  });
});

describe('Settings → Appearance', () => {
  it('theme and language apply at once and are saved', async () => {
    const user = userEvent.setup();
    await renderShell('/settings');
    await pageHeading('nav.settings');

    await user.click(screen.getByRole('radio', { name: t('appearance.themeDark') }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');

    await user.click(screen.getByRole('radio', { name: 'English' }));
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ theme: 'dark', lang: 'en' });

    await user.click(screen.getByRole('radio', { name: 'System' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'light'); // the test OS theme is light
  });

  // Settings has no button for it.
  it.each(['sidebar', 'drawer', 'account menu'])('log out is in the %s', async (place) => {
    const user = userEvent.setup();
    await renderShell('/settings');
    if (place === 'drawer') await user.click(screen.getByRole('button', { name: t('shell.openMenu') }));
    if (place === 'account menu') await user.click(screen.getByRole('button', { name: new RegExp(t('shell.accountMenu')) }));
    const area = place === 'sidebar' ? screen.getByRole('navigation', { name: t('nav.label') }) : place === 'drawer' ? screen.getByRole('dialog') : screen.getByRole('button', { name: new RegExp(t('shell.accountMenu')) }).parentElement!;
    await user.click(within(area).getByRole('button', { name: t('auth.logout') }));
    await screen.findByRole('heading', { name: t('auth.login.title') });
  });
});

describe('404 and error pages', () => {
  it('unknown paths show a translated 404 with a link home', async () => {
    await renderApp('/no/such/page');
    expect(await screen.findByRole('heading', { level: 1, name: t('notFound.title') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('notFound.backHome') })).toHaveAttribute('href', '/');
    await waitFor(() => expect(document.title).toBe(`${t('notFound.title')} | ${t('app.name')}`));
  });

  it('a route that throws shows the translated error page', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Boom(): never {
      throw new Error('boom');
    }
    const router = createMemoryRouter([{ path: '/', Component: Boom, errorElement: <RouteErrorPage /> }]);
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole('heading', { level: 1, name: t('errorPage.title') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('errorPage.reload') })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('the top-level boundary catches errors outside the router', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Boom(): never {
      throw new Error('boom');
    }
    render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('heading', { level: 1, name: t('errorPage.title') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('errorPage.home') })).toHaveAttribute('href', '/');
    spy.mockRestore();
  });
});
