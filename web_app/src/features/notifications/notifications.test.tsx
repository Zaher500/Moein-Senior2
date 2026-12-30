import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { MESSAGES, notificationServer, type NotificationServer } from '../../test/notificationServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { logOut } from '../auth/logOut';
import { toLines } from './kinds';
import './notificationsChunk';

const t = i18n.t.bind(i18n);
const CHECK = '*/api/notifications/user-notifications/';
const MARK = '*/api/notifications/mark-as-read/';

let service: NotificationServer;
let checks: number;
let marks: string[];
/** Of this test: requests of the one before may still end. */
let load: { now: number; most: number };
/** Marking waits for it. */
let gate: Promise<void> | undefined;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  service = notificationServer();
  checks = 0;
  gate = undefined;
  const mine = (load = { now: 0, most: 0 });
  marks = [];
  server.use(
    http.get(CHECK, () => {
      checks += 1;
      const { status, body } = service.answer('GET');
      return HttpResponse.json(body as object, { status });
    }),
    http.post(MARK, async ({ request }) => {
      const sent = (await request.json()) as { notification_id: string };
      marks.push(sent.notification_id);
      mine.most = Math.max(mine.most, ++mine.now);
      await (gate ?? new Promise((resolve) => setTimeout(resolve, 5)));
      mine.now -= 1;
      const { status, body } = service.answer('POST', { ...sent });
      return HttpResponse.json(body as object, { status });
    }),
  );
});

const bell = () => screen.getByRole('button', { name: /^Notifications/ });
const named = (count: number) => (count ? t('notifications.unreadCount', { count }) : t('notifications.title'));
const says = (count: number) => waitFor(() => expect(bell()).toHaveAccessibleName(named(count)));
const panel = () => within(screen.getByRole('group', { name: t('notifications.title') }));
/** "unread: 3 lecture summaries are ready" */
const lines = () =>
  panel()
    .queryAllByRole('link')
    .map((link) => (within(link).queryByText(t('notifications.unread')) ? `unread: ${link.textContent!.replace(t('notifications.unread'), '')}` : link.textContent));

async function open({ path = '/', count }: { path?: string; count: number }) {
  const app = await renderApp(path, { token: makeToken() });
  await screen.findByRole('button', { name: /^Notifications/ });
  await waitFor(() => expect(checks).toBe(1));
  await says(count);
  const user = userEvent.setup();
  return { ...app, user, press: () => user.click(bell()) };
}
const setHidden = (hidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible');
  act(() => void window.dispatchEvent(new Event('visibilitychange')));
};

describe('lines', () => {
  const item = (id: string, kind: keyof typeof MESSAGES, is_read = false) => ({ id, type: MESSAGES[kind][0], message: MESSAGES[kind][1], is_read });
  const short = (...args: Parameters<typeof toLines>) => toLines(...args).map(({ key, unread, ids }) => `${key} ${unread ? 'unread' : 'read'} ${ids.join()}`);

  it('one for each kind, the unread first, the newest kind first', () => {
    const list = [item('1', 'summaryReady', true), item('2', 'transcriptFailed'), item('3', 'summaryReady'), item('4', 'transcriptReady', true), item('5', 'summaryReady')];
    expect(short(list, new Set())).toEqual(['summaryReady unread 5,3', 'transcriptFailed unread 2', 'transcriptReady read 4', 'summaryReady-read read 1']);
    // Read here: the line keeps its key, and the older one joins it.
    expect(short(list, new Set(['5', '3']))).toEqual(['transcriptFailed unread 2', 'summaryReady read 5,3,1', 'transcriptReady read 4']);
  });

  it('"has started" and what we do not know are not there', () => {
    const other = { id: 'x', type: 'summary', message: 'Your invoice is ready', is_read: false };
    const wrongType = { id: 'y', type: 'transcribe', message: MESSAGES.summaryReady[1], is_read: false };
    expect(toLines([item('1', 'summaryStarted'), item('2', 'transcriptStarted'), other, wrongType], new Set())).toEqual([]);
  });

  it.each([
    [1, 'ملخص إحدى محاضراتك جاهز', 'نص أحد تسجيلاتك جاهز', 'الإشعارات، واحد غير مقروء'],
    [2, 'ملخصان جاهزان', 'نصّان جاهزان لتسجيلاتك', 'الإشعارات، اثنان غير مقروءين'],
    [3, '3 ملخصات جاهزة', '3 نصوص جاهزة لتسجيلاتك', 'الإشعارات، 3 غير مقروءة'],
    [11, '11 ملخصاً جاهزاً', '11 نصاً جاهزاً لتسجيلاتك', 'الإشعارات، 11 غير مقروء'],
  ])('Arabic numbers: %i', (count, summary, transcript, label) => {
    setPreferences({ lang: 'ar' });
    expect([t('notifications.summaryReady', { count }), t('notifications.transcriptReady', { count }), named(count)]).toEqual([summary, transcript, label]);
  });
});

describe('the bell', () => {
  it('counts each unread one, up to 9+, and opens no toast', async () => {
    service.add('summaryReady', { count: 9 });
    service.add('summaryStarted', { count: 5 });
    service.add('transcriptReady', { read: true });
    const { press } = await open({ count: 9 });
    expect(bell().querySelector('[data-count]')).toHaveAttribute('data-count', '9');
    service.add('transcriptFailed', { count: 3 });
    await press(); // asks again
    await says(12);
    expect(bell().querySelector('[data-count]')).toHaveAttribute('data-count', '9+');
    expect(lines()).toEqual(['unread: 3 recordings couldn\'t be transcribed', 'unread: 9 lecture summaries are ready', "A recording's transcript is ready"]);
    expect(document.querySelector('[data-toast]')).toBeNull();
  });

  it('a line: all of it is read, and its page opens', async () => {
    const ids = service.add('summaryReady', { count: 5 });
    service.add('transcriptReady');
    const { user, press, router } = await open({ count: 6 });
    await press();
    await user.click(screen.getByRole('link', { name: /5 lecture summaries/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses'));
    expect(screen.queryByRole('group')).toBeNull();
    await says(1);
    await waitFor(() => expect(new Set(marks)).toEqual(new Set(ids)));
    expect(load.most).toBeLessThanOrEqual(3);
    await press();
    await user.click(screen.getByRole('link', { name: /transcript is ready/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/transcription'));
    await says(0);
  });

  it('"Mark all as read": at once, three requests at a time, and the button goes', async () => {
    service.add('summaryReady', { count: 6 });
    service.add('transcriptFailed', { count: 4 });
    const { user, press } = await open({ count: 10 });
    await press();
    await user.click(screen.getByRole('button', { name: t('notifications.markAll') }));
    expect(bell()).toHaveAccessibleName(named(0));
    expect(screen.queryByRole('button', { name: t('notifications.markAll') })).toBeNull();
    expect(screen.getByRole('list', { name: t('notifications.title') })).toHaveFocus();
    expect(lines()).toEqual(["4 recordings couldn't be transcribed", '6 lecture summaries are ready']);
    await waitFor(() => expect(marks).toHaveLength(10));
    expect(load.most).toBe(3);
  });

  it('a mark that failed: only that one is unread again, without a toast', async () => {
    const [bad] = service.add('summaryReady', { count: 3 });
    service.refuse.add(bad);
    const { user, press } = await open({ count: 3 });
    await press();
    await user.click(screen.getByRole('button', { name: t('notifications.markAll') }));
    await says(1);
    expect(lines()).toEqual(['unread: A lecture summary is ready', '2 lecture summaries are ready']);
    expect(document.querySelector('[data-toast]')).toBeNull();
    service.refuse.clear();
    await user.click(screen.getByRole('button', { name: t('notifications.markAll') }));
    await waitFor(() => expect(service.list.every((one) => one.is_read)).toBe(true));
    await says(0);
  });

  it('a check from before the marking, answered after it, makes nothing unread again', async () => {
    service.add('summaryReady', { count: 2 });
    const { user, press } = await open({ count: 2 });
    let release = () => {};
    const old = structuredClone(service.list);
    let answered = false;
    server.use(
      http.get(CHECK, async () => {
        await new Promise<void>((resolve) => (release = resolve));
        answered = true;
        return HttpResponse.json([...old, { id: 'new', type: 'transcribe', message: MESSAGES.transcriptReady[1], is_read: false }]);
      }, { once: true }),
    );
    await press();
    await user.click(screen.getByRole('button', { name: t('notifications.markAll') }));
    await says(0);
    release();
    await waitFor(() => expect(answered).toBe(true));
    await says(1); // only the new one
    expect(lines()).toEqual(["unread: A recording's transcript is ready", '2 lecture summaries are ready']);
  });

  it('nothing yet, and nothing after the service was started again', async () => {
    service.add('summaryReady', { count: 2 });
    const { press } = await open({ count: 2 });
    service.list = [];
    await press();
    await says(0);
    expect(panel().getByText(t('notifications.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('notifications.markAll') })).toBeNull();
  });

  it('the service is down: says so only in the open panel, and only when there is no list yet', async () => {
    service.down = true;
    const { user, press } = await open({ count: 0 });
    expect(screen.queryByRole('alert')).toBeNull();
    await press();
    expect(await panel().findByRole('alert')).toHaveTextContent(t('notifications.error'));
    service.down = false;
    service.add('summaryReady');
    await user.click(screen.getByRole('button', { name: t('notifications.retry') }));
    await says(1);
    await press();
    service.down = true;
    const before = checks;
    await press();
    await waitFor(() => expect(checks).toBe(before + 1));
    expect(lines()).toEqual(['unread: A lecture summary is ready']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Escape gives the focus back; the account menu and the bell close each other', async () => {
    const { user, press } = await open({ count: 0 });
    await press();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group')).toBeNull();
    expect(bell()).toHaveFocus();
    const account = screen.getByRole('button', { name: new RegExp(t('shell.accountMenu')) });
    await press();
    await user.click(account);
    expect(screen.queryByRole('group')).toBeNull();
    expect(account).toHaveAttribute('aria-expanded', 'true');
    await press();
    expect(account).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('group')).toBeInTheDocument();
  });

  it('after logging out nothing of it stays', async () => {
    service.add('summaryReady', { count: 7 });
    const { user, press, queryClient } = await open({ count: 7 });
    let release = () => {};
    gate = new Promise((resolve) => (release = resolve));
    await press();
    await user.click(screen.getByRole('button', { name: t('notifications.markAll') }));
    await waitFor(() => expect(marks).toHaveLength(3));
    await act(() => logOut());
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(marks).toHaveLength(3); // the others are not sent
    expect(queryClient.getQueryCache().findAll({ queryKey: ['notifications'] })).toEqual([]);
  });
});

describe('when it asks', () => {
  it('every minute; not in a hidden tab; and at once when the tab is back after more than a minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    await open({ count: 0 });
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    await pass(61_000);
    expect(checks).toBe(2);

    setHidden(true);
    await pass(30_000);
    setHidden(false); // back soon
    await pass(100);
    expect(checks).toBe(2);

    setHidden(true);
    await pass(300_000);
    expect(checks).toBe(2);
    setHidden(false);
    await pass(100);
    expect(checks).toBe(3);
    await pass(50_000);
    expect(checks).toBe(3); // a minute from the last one
  });
});
