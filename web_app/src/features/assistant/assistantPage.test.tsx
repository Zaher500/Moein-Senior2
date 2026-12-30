import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { formatTime } from '../../i18n/formatDate';
import { makeMe, makeToken } from '../../test/fixtures';
import { CRASH } from '../../test/chatErrors';
import { chatId, useAssistant as installAssistant, type AssistantDb } from '../../test/msw/assistant';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import './AnswerText'; // loaded before the tests' clock starts (renderApp.tsx)
import './assistantChunk';
import { groupByDay } from './queries';
import { sendStore, sendTiming } from './sendStore';
import { isolate } from './text';
import { storageKey } from './storage';
import { WaitingAnswer } from './WaitingAnswer';

const t = i18n.t.bind(i18n);
const realTiming = { ...sendTiming };
let db: AssistantDb;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  window.scrollTo = () => {}; // jsdom has none
  db = installAssistant();
  Object.assign(sendTiming, { pollMs: 10, confirmAfterMs: 3e5, giveUpMs: 3e5 });
});
afterEach(() => Object.assign(sendTiming, realTiming));

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: t('assistant.composer.label') });
const sendButton = () => screen.getByRole('button', { name: t('assistant.composer.send') });
const thread = () => screen.getByRole('list', { name: t('assistant.thread.label') });
const panel = () => screen.getByRole('complementary', { name: t('assistant.conversations') });
const title = (name: string) => screen.findByRole('heading', { level: 2, name });
const forever = () => new Promise<Response>(() => {});

async function open(path = '/assistant') {
  const app = await renderApp(path, { token: makeToken() });
  if (path.startsWith('/assistant')) await screen.findByRole('complementary', { name: t('assistant.conversations') });
  return { ...app, user: userEvent.setup(), path: () => app.router.state.location.pathname };
}

describe('a new conversation', () => {
  it('greets with the name as it is now, not as it was at login', async () => {
    server.use(http.get('*/api/me/', () => HttpResponse.json(makeMe({ username: 'sara2' }))));
    await open(); // the token still says sara
    expect(await title(t('assistant.welcome.title', { name: 'sara2' }))).toBeInTheDocument();
  });

  it('asks, keeps the composer mounted and focused, and gets its own URL', async () => {
    const { user, path } = await open();
    expect(await title(t('assistant.welcome.title', { name: 'sara' }))).toBeInTheDocument();
    const before = box();
    await user.type(before, 'What is an index?{Enter}');
    expect(await screen.findByText('Answer to What is an index?')).toBeInTheDocument();
    expect(path()).toBe(`/assistant/${db.conversations[0].session_id}`);
    expect(box()).toBe(before);
    expect(before).toHaveFocus();
    expect(before).toHaveValue('');
    expect(await within(panel()).findByRole('link', { name: 'What is an index?' })).toHaveAttribute('aria-current', 'page');
    expect(db.sent).toEqual(['What is an index?']);
  });

  it('asked before the list of conversations arrived: it is in the list', async () => {
    db.add('An older one', ['Q', 'A']);
    const old = [...db.conversations];
    let answerFirst = () => {};
    let lists = 0;
    server.use(
      http.get('*/api/chat/sessions/', async () => {
        if (++lists > 1) return undefined; // the next ones as usual
        await new Promise<void>((resolve) => (answerFirst = resolve));
        return HttpResponse.json(old.map(({ session_id, title, created_at }) => ({ session_id, title, created_at, student_id: 's' })));
      }),
    );
    const { user } = await open();
    await user.type(box(), 'What is an index?{Enter}');
    expect(await screen.findByText('Answer to What is an index?')).toBeInTheDocument();
    answerFirst();
    expect(await within(panel()).findByRole('link', { name: 'An older one' })).toBeInTheDocument();
    expect(within(panel()).getByRole('link', { name: 'What is an index?' })).toBeInTheDocument();
  });

  it('a starter fills the composer without sending, and never drops what was typed', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: t('assistant.welcome.explain') }));
    expect(box()).toHaveValue('Explain ');
    await waitFor(() => expect(box()).toHaveFocus());
    await user.click(screen.getByRole('button', { name: t('assistant.welcome.quiz') }));
    expect(box()).toHaveValue('Quiz me on ');
    await user.clear(box());
    await user.type(box(), 'joins');
    await user.click(screen.getByRole('button', { name: t('assistant.welcome.explain') }));
    expect(box()).toHaveValue('Explain joins');
    expect(db.sent).toEqual([]);
    expect(db.conversations).toEqual([]);
  });

  it('has no control for what is not there yet (stop, rename)', async () => {
    db.add('Chat', ['Q', 'A']);
    await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    expect(screen.queryByRole('button', { name: /stop|rename/i })).toBeNull();
  });
});

describe('the composer', () => {
  it('Shift+Enter and an input method’s Enter do not send', async () => {
    const { user } = await open();
    await user.type(box(), 'one{Shift>}{Enter}{/Shift}two');
    expect(box()).toHaveValue('one\ntwo');
    fireEvent.compositionStart(box());
    fireEvent.keyDown(box(), { key: 'Enter' });
    fireEvent.compositionEnd(box());
    expect(db.conversations).toEqual([]);
  });

  it('on touch screens Enter makes a new line', async () => {
    const original = window.matchMedia;
    window.matchMedia = (query) => ({ ...original(query), matches: query === '(pointer: coarse)' });
    const { user } = await open();
    await user.type(box(), 'one{Enter}two');
    expect(box()).toHaveValue('one\ntwo');
    expect(db.conversations).toEqual([]);
  });

  it('too long: the text is kept whole, and it says why it cannot be sent', async () => {
    const { user } = await open();
    fireEvent.change(box(), { target: { value: 'x'.repeat(1799) } });
    expect(screen.queryByText(/of 2000/)).toBeNull();
    fireEvent.change(box(), { target: { value: 'x'.repeat(2010) } });
    expect(box().value).toHaveLength(2010);
    expect(screen.getByText(t('assistant.composer.count', { count: 2010, max: 2000 }))).toBeInTheDocument();
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true');
    expect(sendButton()).toHaveAccessibleDescription(t('assistant.composer.tooLong'));
    await user.click(sendButton());
    expect(db.conversations).toEqual([]);
  });

  it('keeps a draft for each conversation', async () => {
    db.add('First', ['Q1', 'A1']);
    db.add('Second', ['Q2', 'A2']);
    const { user } = await open(`/assistant/${db.conversations[0].session_id}`);
    await screen.findByText('A1');
    await user.type(box(), 'draft one');
    await user.click(await within(panel()).findByRole('link', { name: 'Second' }));
    await screen.findByText('A2');
    expect(box()).toHaveValue('');
    await user.click(within(panel()).getByRole('link', { name: 'First' }));
    expect(box()).toHaveValue('draft one');
  });

  it('while waiting the next message can be typed but not sent', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = forever;
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'first{Enter}');
    expect((await screen.findAllByText(t('assistant.waiting.title'))).length).toBeGreaterThan(0);
    await user.type(box(), 'second{Enter}');
    expect(box()).toHaveValue('second');
    expect(sendButton()).toHaveAccessibleDescription(t('assistant.composer.waitForAnswer'));
    expect(db.sent).toEqual(['first']);
  });
});

describe('waiting', () => {
  it.each([
    [2, null, false],
    [12, 'assistant.waiting.long', true],
    [40, 'assistant.waiting.still', true],
  ] as const)('after %i s', (seconds, detail, elapsed) => {
    render(<WaitingAnswer sentAt={Date.now() - seconds * 1000} phase="sending" />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(t('assistant.waiting.title') + (detail ? t(detail) : ''));
    expect(screen.queryByTestId('elapsed') !== null).toBe(elapsed);
  });
});

describe('answers that are not answers', () => {
  const FAILED = "Sorry, I couldn't generate a response right now. Please try again.";

  it('fixed failure sentences and empty answers show as failures; "Ask again" fills the composer', async () => {
    db.add('Chat', ['Q1', FAILED, 'Q2', '', 'Q3', "Your lectures don't cover this."]);
    const { user } = await open(`/assistant/${chatId(1)}`);
    expect(await screen.findAllByText(t('assistant.problem.failed'))).toHaveLength(2);
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(screen.getByText("Your lectures don't cover this.")).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: t('assistant.problem.askAgain') })[1]);
    expect(box()).toHaveValue('Q2');
    expect(db.sent).toEqual([]);
  });

  it('a question that was never answered says so', async () => {
    db.add('Chat', ['Lonely']);
    await open(`/assistant/${chatId(1)}`);
    expect(await screen.findByText(t('assistant.problem.noAnswer'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('assistant.problem.checkAgain') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('assistant.problem.askAgain') })).toBeInTheDocument();
  });

  it('a cut answer says so', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = (id, text) => db.answer(id, text, 'Half of it', { warnings: ['answer_truncated'] });
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'More{Enter}');
    expect(await screen.findByText('Half of it')).toBeInTheDocument();
    expect(screen.getByText(t('assistant.problem.truncated'))).toBeInTheDocument();
  });

  // The backend warns when any one of its searches failed; it is also given the earlier answers.
  it.each([
    ['first answer, nothing found', [], false, 'searchNone'],
    ['another search found passages', [], true, 'searchPart'],
    ['a follow-up', ['Q', 'A'], false, 'searchPart'],
  ] as const)('the lecture search failed (%s): a note that is true', async (_name, before, found, text) => {
    db.add('Chat', [...before]);
    const passage = { type: 'course' as const, ref: 1, lecture_id: null, course_id: null, lecture_name: null, course_name: null };
    db.onSend = (id, question) => db.answer(id, question, 'An answer', { warnings: ['course_search_unavailable'] }, found ? [passage] : undefined);
    const { user } = await open(`/assistant/${chatId(1)}`);
    await waitFor(() => expect(box()).toBeEnabled());
    await user.type(box(), 'More{Enter}');
    const notice = await within(thread()).findByText(t(`assistant.problem.${text}`));
    // Before the answer, and heard with "The answer is here."
    expect(notice.compareDocumentPosition(screen.getByText('An answer'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByText(new RegExp(`^${t('assistant.thread.arrived')} `))).toHaveTextContent(t(`assistant.problem.${text}`));
    await user.click(screen.getByRole('button', { name: t('assistant.problem.askAgain') }));
    expect(box()).toHaveValue('More');
    expect(db.sent).toEqual(['More']);
  });

  it('the server fails: no answer at once, and "Ask again" fills the composer', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = (id, text) => {
      db.save(id, 'user', text);
      return new HttpResponse(CRASH.body, { status: CRASH.status, headers: { 'Content-Type': CRASH.contentType } });
    };
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'More{Enter}');
    expect(await screen.findByText(t('assistant.problem.failed'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('assistant.problem.checkAgain') })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('assistant.problem.askAgain') }));
    expect(box()).toHaveValue('More');
    expect(db.sent).toEqual(['More']);
  });

  it('a refusal brings the text back with its reason', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = () => HttpResponse.json({ error: 'x', code: 'daily_quota_exceeded' }, { status: 429 });
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'More{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(t('assistant.refused.quota'));
    expect(box()).toHaveValue('More');
    expect(within(thread()).queryByText('More')).toBeNull();
  });

  it('a refusal with a time counts down, keeps Send disabled until it ends, then goes', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = () => HttpResponse.json({ error: 'x', code: 'rate_limited', retry_after_seconds: 2 }, { status: 429 });
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'More{Enter}');
    const shown = (time: string) => t('assistant.refused.rateFor', { time });
    // Seen and read out: the live time is hidden from screen readers, which get the first one only.
    expect(await screen.findAllByText(shown('0:02'))).toHaveLength(2);
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true');
    expect(sendButton()).toHaveAccessibleDescription(expect.stringContaining(shown('0:02')));
    await user.type(box(), '!{Enter}');
    expect(db.sent).toEqual(['More']);
    expect(await screen.findByText(shown('0:01'))).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(shown('0:02'))).toHaveClass('sr-only');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(sendButton()).toHaveAttribute('aria-disabled', 'false');
    expect(box()).toHaveValue('More!');
  });

  it('the daily limit shows when it ends', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = () => HttpResponse.json({ error: 'x', code: 'daily_quota_exceeded', retry_after_seconds: 7200, quota: {} }, { status: 429 });
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'More{Enter}');
    const time = formatTime(Date.now() + 7_200_000, 'en');
    expect(await screen.findByRole('alert')).toHaveTextContent(t('assistant.refused.quotaUntil', { time }));
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true');
  });

  it('a lost question offers "Send again" and "Edit"; the next one waits', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = () => HttpResponse.error();
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'Lost{Enter}');
    // The last word is in an element of its own (the dots stay beside it).
    await waitFor(() => expect(screen.getAllByRole('status').some((s) => s.textContent === t('assistant.waiting.checking'))).toBe(true));
    expect(screen.queryByRole('button', { name: t('assistant.problem.sendAgain') })).toBeNull();
    await user.type(box(), 'Next');
    sendTiming.confirmAfterMs = 0; // the minute has passed
    expect(await screen.findByRole('button', { name: t('assistant.problem.sendAgain') })).toBeInTheDocument();
    expect(sendButton()).toHaveAccessibleDescription(t('assistant.composer.finishFirst'));
    await user.click(screen.getByRole('button', { name: t('assistant.problem.edit') }));
    expect(box()).toHaveValue('Lost\n\nNext');
    expect(db.sent).toEqual(['Lost']);
  });
});

describe('copy', () => {
  it('copies the answer’s text and says so', async () => {
    db.add('Chat', ['Q', '**Bold** answer']);
    const { user } = await open(`/assistant/${chatId(1)}`);
    await user.click(await screen.findByRole('button', { name: t('assistant.answer.copyLabel') }));
    expect(await navigator.clipboard.readText()).toBe('**Bold** answer');
    expect(await screen.findByRole('button', { name: t('assistant.answer.copied') })).toBeInTheDocument();
  });
});

describe('opening conversations', () => {
  it('an unknown or foreign id shows "not found"; a malformed one without a request', async () => {
    await open(`/assistant/${chatId(77)}`);
    expect(await title(t('assistant.notFound.title'))).toBeInTheDocument();
    expect(db.reads).toBe(1);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('malformed id', async () => {
    await open('/assistant/nonsense');
    expect(await title(t('assistant.notFound.title'))).toBeInTheDocument();
    expect(db.reads).toBe(0);
  });

  it('moves focus to the title of the opened conversation, not to the h1', async () => {
    db.add('First', ['Q1', 'A1']);
    db.add('Second', ['Q2', 'A2']);
    const { user } = await open(`/assistant/${db.conversations[0].session_id}`);
    await user.click(await within(panel()).findByRole('link', { name: 'Second' }));
    await waitFor(async () => expect(await title('Second')).toHaveFocus());
    await user.click(within(panel()).getByRole('link', { name: t('assistant.newConversation') }));
    await waitFor(() => expect(box()).toHaveFocus());
  });

  it('shows the backend’s default title in the page’s language', async () => {
    db.add('New Chat', ['Q', 'A']);
    await open(`/assistant/${chatId(1)}`);
    expect(await title(t('assistant.newConversation'))).toBeInTheDocument();
    expect(screen.queryByText('New Chat')).toBeNull();
  });

  it('groups by the day it was started', () => {
    const now = new Date(2026, 11, 24, 15).getTime();
    const at = (day: number, hour: number) => ({ session_id: `${day}-${hour}`, title: '', created_at: new Date(2026, 11, day, hour).toISOString() });
    const groups = groupByDay([at(10, 9), at(23, 0), at(24, 0), at(22, 23), at(24, 14)], now);
    expect(groups.map((g) => [g.day, g.conversations.map((c) => c.session_id)])).toEqual([
      ['today', ['24-14', '24-0']],
      ['yesterday', ['23-0']],
      ['earlier', ['22-23', '10-9']],
    ]);
  });
});

describe('the session ends during a send', () => {
  it('goes to login and forgets the question and the drafts', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = () => HttpResponse.json({ error: 'Token expired' }, { status: 401 });
    const { user, path } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'Private{Enter}');
    await waitFor(() => expect(path()).toBe('/login'));
    expect(sessionStorage.getItem(storageKey('user-1'))).toBeNull();
    expect(sendStore.draft(chatId(1))).toBe('');
    expect(sendStore.pending(chatId(1))).toBeUndefined();
  });

  it('a logout clears saved drafts even when the assistant was not opened', async () => {
    sessionStorage.setItem(storageKey('user-1'), JSON.stringify({ drafts: [['new', 'old']], pendings: [], truncated: [] }));
    const { user } = await open('/settings');
    await user.click((await screen.findAllByRole('button', { name: t('auth.logout') }))[0]);
    await waitFor(() => expect(sessionStorage.getItem(storageKey('user-1'))).toBeNull());
  });
});

describe('deleting', () => {
  const deleteButton = (name: string) => within(panel()).findByRole('button', { name: t('assistant.delete.label', { name }) });
  const confirm = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));

  it('asks, leaves the open conversation, and Undo opens it again', async () => {
    db.add('Chat', ['Q', 'A']);
    const { user, path } = await open(`/assistant/${chatId(1)}`);
    await user.click(await deleteButton('Chat'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(t('assistant.delete.body'));
    await confirm(user);
    await waitFor(() => expect(path()).toBe('/assistant'));
    expect(within(panel()).queryByRole('link', { name: 'Chat' })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('lectures.delete.undo') }));
    await waitFor(() => expect(path()).toBe(`/assistant/${chatId(1)}`));
    expect(await screen.findByText('A')).toBeInTheDocument();
    expect(db.deleted).toEqual([]);
  });

  it('says "deleted" only after the server confirms', async () => {
    db.add('Chat', ['Q', 'A']);
    db.add('Other', ['Q', 'B']);
    const { user, path } = await open('/assistant');
    await user.click(await deleteButton('Other'));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
    const pendingText = t('assistant.delete.pending', { name: isolate('Other') });
    expect(screen.getByText(pendingText)).toBeInTheDocument();
    expect(db.deleted).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(10_500));
    expect(await screen.findByText(t('assistant.delete.done', { name: isolate('Other') }))).toBeInTheDocument();
    vi.useRealTimers();
    expect(db.deleted).toHaveLength(1);
    expect(path()).toBe('/assistant');
  });

  it('not while its answer is being prepared', async () => {
    db.add('Chat', ['Q', 'A']);
    db.onSend = forever;
    const { user } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'Go{Enter}');
    await user.click(await deleteButton('Chat'));
    expect(await screen.findByText(t('assistant.delete.busy'))).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('leaving the page during a send', () => {
  it('a toast tells when the answer is there, and opens it', async () => {
    db.add('Chat', ['Q', 'A']);
    let finish = () => {};
    db.onSend = (id, text) => new Promise((resolve) => (finish = () => resolve(db.answer(id, text))));
    const { user, path } = await open(`/assistant/${chatId(1)}`);
    await screen.findByText('A');
    await user.type(box(), 'Later{Enter}');
    await waitFor(() => expect(db.sent).toEqual(['Later']));
    await user.click(screen.getAllByRole('link', { name: t('nav.settings') })[0]);
    await waitFor(() => expect(screen.queryByRole('textbox', { name: t('assistant.composer.label') })).toBeNull()); // left, not only on the way
    finish();
    await user.click(await screen.findByRole('button', { name: t('assistant.toast.show') }));
    expect(await screen.findByText('Answer to Later')).toBeInTheDocument();
    expect(path()).toBe(`/assistant/${chatId(1)}`);
  });
});
