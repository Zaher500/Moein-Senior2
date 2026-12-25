import type { QueryClient } from '@tanstack/react-query';
import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSession, signIn, signOut } from '../auth/session';
import { createQueryClient, queryKeys } from '../../shared/api/queryClient';
import { makeToken } from '../../test/fixtures';
import { CRASH, CRASH_DEBUG, GATEWAY_TIMEOUT, NO_CONNECTION } from '../../test/chatErrors';
import { useAssistant as installAssistant, type AssistantDb } from '../../test/msw/assistant';
import type { ConversationDetail } from './api';
import { answerFailure } from './failureTexts';
import { findExchange, NEW, sendStore, sendTiming } from './sendStore';
import { storageKey } from './storage';
import { MAX_QUESTION, questionLength, titleFrom } from './text';

const realTiming = { ...sendTiming };
const FAILED = "Sorry, I couldn't generate a response right now. Please try again.";
let db: AssistantDb;
let queryClient: QueryClient;
let notify: ReturnType<typeof vi.fn<(id: string, outcome: 'answered' | 'problem') => void>>;

/** Waits for an event, never for a time: these tests must also pass on a busy machine. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 3000, interval: 10 });
const minutePassed = () => (sendTiming.confirmAfterMs = 0);
const threeMinutesPassed = () => (sendTiming.giveUpMs = 0);
const connect = () => sendStore.connect({ queryClient, notify });
const messagesOf = (id: string) => queryClient.getQueryData<ConversationDetail>(queryKeys.assistant.detail(id))?.messages ?? [];
const phase = (id: string) => sendStore.pending(id)?.phase;
/** A conversation as the page has it: read, on screen. */
function openConversation(texts: string[] = ['Old question', 'Old answer']) {
  const conversation = db.add('Chat', texts);
  const id = conversation.session_id;
  queryClient.setQueryData<ConversationDetail>(queryKeys.assistant.detail(id), { session: conversation, messages: [...conversation.messages] });
  sendStore.view(id);
  return id;
}
const send = (id: string, text: string) => sendStore.send(id, text, messagesOf(id));
const reload = () => {
  sendStore.reset(); // memory is gone, sessionStorage stays
  queryClient = createQueryClient();
  connect();
};

beforeEach(() => {
  db = installAssistant();
  queryClient = createQueryClient();
  notify = vi.fn();
  signIn(makeToken());
  connect();
  Object.assign(sendTiming, { pollMs: 10, confirmAfterMs: 1e6, giveUpMs: 1e6 });
});
afterEach(() => Object.assign(sendTiming, realTiming));

describe('real timing', () => {
  it('60 s before "Send again", 3 min before "no answer", a read every 5 s', () => {
    expect(realTiming).toEqual({ pollMs: 5_000, confirmAfterMs: 60_000, giveUpMs: 180_000 });
  });
});

describe('sending', () => {
  it('adds the question and the answer, and marks the answer as just arrived', async () => {
    const id = openConversation();
    send(id, '  Hello  ');
    expect(phase(id)).toBe('sending');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(messagesOf(id).map((m) => m.content)).toEqual(['Old question', 'Old answer', 'Hello', 'Answer to Hello']);
    expect(sendStore.hasArrived(messagesOf(id).at(-1)!.message_id)).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it('a double click sends once', async () => {
    const id = openConversation();
    send(id, 'Once');
    send(id, 'Once');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(db.sent).toEqual(['Once']);
  });

  it('a first question creates one conversation named after it; the text typed meanwhile moves along', async () => {
    sendStore.view(NEW);
    const onCreated = vi.fn();
    const done = sendStore.sendFirst('Explain  indexes', onCreated);
    void sendStore.sendFirst('Explain  indexes', onCreated); // double click
    sendStore.setDraft(NEW, 'And then?');
    await done;
    expect(db.conversations.map((c) => c.title)).toEqual(['Explain indexes']);
    const id = db.conversations[0].session_id;
    expect(onCreated).toHaveBeenCalledExactlyOnceWith(id);
    expect(sendStore.draft(id)).toBe('And then?');
    expect(sendStore.draft(NEW)).toBe('');
    await until(() => expect(db.sent).toEqual(['Explain  indexes']));
  });

  it('created but the send is refused: the next try uses the same conversation', async () => {
    sendStore.view(NEW);
    db.onSend = () => HttpResponse.json({ error: 'busy', code: 'llm_busy' }, { status: 503 });
    await sendStore.sendFirst('Hi', () => {});
    const id = db.conversations[0].session_id;
    await until(() => expect(sendStore.refusal(id)?.why).toBe('busy'));
    expect(sendStore.draft(id)).toBe('Hi');
    db.onSend = (to, text) => db.answer(to, text);
    send(id, sendStore.draft(id));
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(db.conversations).toHaveLength(1);
  });

  it('left the page: the send goes on, and a toast tells', async () => {
    const id = openConversation();
    const leave = sendStore.view(id);
    send(id, 'Bye');
    leave();
    await until(() => expect(notify).toHaveBeenCalledExactlyOnceWith(id, 'answered'));
    expect(messagesOf(id).at(-1)!.content).toBe('Answer to Bye');
  });

  it('remembers an answer that stopped at the limit, and one whose search failed, also after a reload', async () => {
    const id = openConversation();
    db.onSend = (to, text) => db.answer(to, text, 'Long', { warnings: ['course_search_unavailable', 'answer_truncated'] });
    send(id, 'Tell me all');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    const answer = messagesOf(id).at(-1)!.message_id;
    expect(sendStore.isTruncated(answer)).toBe(true);
    expect(sendStore.searchFailed(answer)).toBe(true);
    reload();
    sendStore.getVersion();
    expect(sendStore.isTruncated(answer)).toBe(true);
    expect(sendStore.searchFailed(answer)).toBe(true);
  });
});

describe('clear refusals: nothing was saved, the text comes back at once', () => {
  it.each([
    [429, { error: 'x', code: 'rate_limited', retry_after_seconds: 30 }, 'rate'],
    [429, { error: 'x', code: 'daily_quota_exceeded', retry_after_seconds: 3000, quota: {} }, 'quota'],
    [503, { error: 'x', code: 'llm_busy', retry_after_seconds: 5 }, 'busy'],
    [502, { error: 'x', code: 'llm_unavailable' }, 'busy'],
    [400, { content: ['This field may not be blank.'] }, { key: 'errors.required' }],
  ])('%i %o', async (status, body, refusal) => {
    const id = openConversation();
    db.onSend = () => HttpResponse.json(body, { status });
    send(id, 'Question');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(sendStore.draft(id)).toBe('Question');
    if (status === 400) expect(sendStore.refusal(id)?.why).toHaveProperty('key');
    else expect(sendStore.refusal(id)?.why).toBe(refusal);
    const seconds = (body as { retry_after_seconds?: number }).retry_after_seconds;
    if (seconds) expect(Math.abs(sendStore.refusal(id)!.until! - Date.now() - seconds * 1000)).toBeLessThan(2000);
    else expect(sendStore.refusal(id)?.until).toBeUndefined();
    expect(db.reads).toBe(0);
  });

  it('with a time: nothing is sent before it, edits keep the notice, and then it goes by itself', async () => {
    const id = openConversation();
    db.onSend = () => HttpResponse.json({ error: 'x', code: 'llm_busy', retry_after_seconds: 1 }, { status: 503 });
    send(id, 'Question');
    await until(() => expect(sendStore.refusal(id)?.why).toBe('busy'));
    sendStore.setDraft(id, 'Question, edited');
    expect(sendStore.refusal(id)?.why).toBe('busy');
    send(id, 'Question, edited');
    expect(sendStore.pending(id)).toBeUndefined();
    await until(() => expect(sendStore.refusal(id)).toBeUndefined());
    db.onSend = (to, text) => db.answer(to, text);
    send(id, 'Question, edited');
    await until(() => expect(db.sent).toEqual(['Question', 'Question, edited']));
  });

  it('without a time: the notice goes with the next edit', async () => {
    const id = openConversation();
    db.onSend = () => HttpResponse.json({ error: 'x', code: 'llm_unavailable' }, { status: 502 });
    send(id, 'Question');
    await until(() => expect(sendStore.refusal(id)?.why).toBe('busy'));
    sendStore.setDraft(id, 'Question!');
    expect(sendStore.refusal(id)).toBeUndefined();
  });

  it('the daily limit without seconds: until its reset time', async () => {
    const id = openConversation();
    const resetsAt = Date.now() + 3_600_000;
    db.onSend = () => HttpResponse.json({ error: 'x', code: 'daily_quota_exceeded', quota: { resets_at: new Date(resetsAt).toISOString() } }, { status: 429 });
    send(id, 'Question');
    await until(() => expect(sendStore.refusal(id)).toEqual({ why: 'quota', until: resetsAt }));
  });

  it('never replaces what the student typed while waiting', async () => {
    const id = openConversation();
    db.onSend = () => HttpResponse.json({ error: 'x', code: 'llm_busy' }, { status: 503 });
    send(id, 'First');
    sendStore.setDraft(id, 'Second');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(sendStore.draft(id)).toBe('First\n\nSecond');
  });

  it('404: the conversation is gone, so the question moves to a new one', async () => {
    const id = openConversation();
    db.conversations = [];
    send(id, 'Question');
    await until(() => expect(sendStore.refusal(NEW)?.why).toBe('gone'));
    expect(sendStore.draft(NEW)).toBe('Question');
  });
});

const real = ({ status, contentType, body }: typeof CRASH) => new HttpResponse(body, { status, headers: { 'Content-Type': contentType } });

describe('the server failed: the history is read at once, with no waiting for minutes', () => {
  const crashes = [
    ['Django’s debug page', CRASH_DEBUG],
    ['Django’s plain page', CRASH],
  ] as const;

  it.each(crashes)('%s, the question was saved: no answer, after one read', async (_name, crash) => {
    const id = openConversation();
    db.onSend = (to, text) => {
      db.save(to, 'user', text);
      return real(crash);
    };
    send(id, 'Q');
    await until(() => expect(phase(id)).toBe('noAnswer'));
    expect(db.reads).toBe(1);
    expect(db.sent).toEqual(['Q']);
    expect(messagesOf(id).filter((m) => m.content === 'Q')).toHaveLength(1);
    // Also after a reload, which reads it again.
    reload();
    expect(sendStore.pending(id)).toMatchObject({ phase: 'noAnswer', ended: expect.any(Number) as number });
  });

  it.each(crashes)('%s, nothing was saved: "Send again", which reads once more and sends it once', async (_name, crash) => {
    const id = openConversation();
    db.onSend = () => real(crash);
    send(id, 'Q');
    await until(() => expect(phase(id)).toBe('notSent'));
    expect(db.reads).toBe(1);
    db.onSend = (to, text) => db.answer(to, text);
    await sendStore.sendAgain(id);
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(messagesOf(id).filter((m) => m.content === 'Q')).toHaveLength(1);
  });

  it('the answer was saved before it failed: it is shown', async () => {
    const id = openConversation();
    db.onSend = (to, text) => {
      db.answer(to, text);
      return real(CRASH);
    };
    send(id, 'Q');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(messagesOf(id).at(-1)!.content).toBe('Answer to Q');
  });

  it('a read that began before the failure decides nothing', async () => {
    const id = openConversation();
    const before = { session: db.find(id)!, messages: [...db.find(id)!.messages] };
    db.onSend = (to, text) => {
      db.save(to, 'user', text);
      return real(CRASH);
    };
    const readAt = Date.now() - 1;
    send(id, 'Q');
    await until(() => expect(sendStore.pending(id)?.ended).toBeDefined());
    sendStore.observe(id, before, readAt);
    expect(phase(id)).not.toBe('notSent');
    await until(() => expect(phase(id)).toBe('noAnswer'));
  });

  it('the gateway’s timeout is also a 500, but the answer may still come', async () => {
    const id = openConversation();
    db.onSend = (to, text) => {
      db.save(to, 'user', text);
      return real(GATEWAY_TIMEOUT);
    };
    send(id, 'Q');
    await until(() => expect(db.reads).toBeGreaterThan(2));
    expect(phase(id)).toBe('waiting');
    db.save(id, 'assistant', 'Late');
    await until(() => expect(messagesOf(id).at(-1)!.content).toBe('Late'));
  });
});

describe('unknown outcomes: read the history, never re-send alone', () => {
  const unknown: Array<[string, () => Response]> = [
    ['gateway timeout (500)', () => real(GATEWAY_TIMEOUT)],
    ['503 without a code', () => real(NO_CONNECTION)],
    ['an HTML 502', () => new HttpResponse('<html>', { status: 502 })],
    ['network error', () => HttpResponse.error()],
  ];

  it.each(unknown)('%s, saved later: the answer is found', async (_name, response) => {
    const id = openConversation();
    db.onSend = response;
    send(id, 'Slow');
    await until(() => expect(phase(id)).toBe('checking'));
    db.save(id, 'user', 'Slow');
    await until(() => expect(phase(id)).toBe('waiting'));
    db.save(id, 'assistant', 'Late answer');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(messagesOf(id).at(-1)!.content).toBe('Late answer');
    expect(db.sent).toEqual(['Slow']);
  });

  it.each(unknown)('%s, never saved: "Send again" only after the minute and a fresh read', async (_name, response) => {
    const id = openConversation();
    db.onSend = response;
    send(id, 'Lost');
    await until(() => expect(db.reads).toBeGreaterThan(2));
    expect(phase(id)).toBe('checking'); // read several times, but the minute has not passed
    const before = db.reads;
    minutePassed();
    await until(() => expect(phase(id)).toBe('notSent'));
    expect(db.reads).toBeGreaterThan(before);
    expect(db.sent).toEqual(['Lost']);

    db.onSend = (to, text) => db.answer(to, text);
    const reads = db.reads;
    await sendStore.sendAgain(id);
    expect(db.reads).toBe(reads + 1);
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(db.sent).toEqual(['Lost', 'Lost']);
  });

  it('"Send again" does not send when the question turns out to be there', async () => {
    const id = openConversation();
    minutePassed();
    db.onSend = () => HttpResponse.error();
    send(id, 'Lost');
    await until(() => expect(phase(id)).toBe('notSent'));
    db.save(id, 'user', 'Lost');
    db.save(id, 'assistant', 'Found');
    await sendStore.sendAgain(id);
    expect(db.sent).toEqual(['Lost']);
    expect(sendStore.pending(id)).toBeUndefined();
    expect(messagesOf(id).at(-1)!.content).toBe('Found');
  });

  it('an earlier identical question does not count as this one', async () => {
    const id = openConversation(['Same', 'Old answer']);
    minutePassed();
    db.onSend = () => HttpResponse.error();
    send(id, 'Same');
    await until(() => expect(phase(id)).toBe('notSent'));
  });

  it('"Edit" returns the text and sends nothing', async () => {
    const id = openConversation();
    minutePassed();
    db.onSend = () => HttpResponse.error();
    send(id, 'Lost');
    await until(() => expect(phase(id)).toBe('notSent'));
    sendStore.edit(id);
    expect(sendStore.draft(id)).toBe('Lost');
    expect(sendStore.pending(id)).toBeUndefined();
    expect(db.sent).toEqual(['Lost']);
  });

  it('saved but no answer in 3 min: "Check again" finds a later one', async () => {
    const id = openConversation();
    db.onSend = (to, text) => {
      db.save(to, 'user', text);
      return HttpResponse.error();
    };
    send(id, 'Hm');
    await until(() => expect(phase(id)).toBe('waiting'));
    threeMinutesPassed();
    await until(() => expect(phase(id)).toBe('noAnswer'));
    db.save(id, 'assistant', 'Finally');
    sendStore.checkAgain(id);
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
    expect(messagesOf(id).at(-1)!.content).toBe('Finally');
  });
});

describe('findExchange', () => {
  const m = (message_id: string, role: 'user' | 'assistant', content: string) => ({ message_id, role, content, created_at: '' });
  it('needs a new id and our text, and takes the answer after it', () => {
    const messages = [m('1', 'user', 'A'), m('2', 'assistant', 'a'), m('3', 'user', 'other tab'), m('4', 'user', 'A'), m('5', 'assistant', 'new')];
    const { question, answer } = findExchange(messages, { content: 'A', knownIds: ['1', '2'] });
    expect([question?.message_id, answer?.message_id]).toEqual(['4', '5']);
    expect(findExchange(messages.slice(0, 3), { content: 'A', knownIds: ['1', '2'] }).question).toBeUndefined();
  });
});

describe('reload and session', () => {
  it('a reload during a send finds the answer in the history', async () => {
    const id = openConversation();
    db.onSend = () => new Promise<Response>(() => {});
    send(id, 'Reloaded');
    db.save(id, 'user', 'Reloaded');
    reload();
    expect(phase(id)).toBe('checking');
    await until(() => expect(phase(id)).toBe('waiting'));
    db.save(id, 'assistant', 'Still here');
    await until(() => expect(messagesOf(id).at(-1)?.content).toBe('Still here'));
  });

  it('a reload while the conversation is being created gives the text back', () => {
    void sendStore.sendFirst('Not asked yet', () => {});
    reload();
    sendStore.getVersion();
    expect(sendStore.draft(NEW)).toBe('Not asked yet');
  });

  it('a question left unanswered elsewhere is waited for', async () => {
    const { session_id: id } = db.add('Chat', ['Asked in another tab'], new Date().toISOString());
    const session = db.find(id)!;
    sendStore.observe(id, { session, messages: [...session.messages] }, Date.now());
    expect(phase(id)).toBe('waiting');
    db.save(id, 'assistant', 'There');
    await until(() => expect(sendStore.pending(id)).toBeUndefined());
  });

  it('logout clears drafts and the pending question, in memory and storage', () => {
    const id = openConversation();
    db.onSend = () => new Promise<Response>(() => {});
    sendStore.setDraft(NEW, 'secret');
    send(id, 'Pending');
    const key = storageKey(getSession()!.claims.userId);
    expect(sessionStorage.getItem(key)).toContain('secret');
    signOut();
    expect(sessionStorage.getItem(key)).toBeNull();
    signIn(makeToken());
    sendStore.getVersion();
    expect(sendStore.draft(NEW)).toBe('');
    expect(sendStore.pending(id)).toBeUndefined();
  });

  it('another student (login in another tab) never sees them', () => {
    sendStore.setDraft(NEW, 'mine');
    signIn(makeToken({ userId: 'user-2' }));
    sendStore.getVersion();
    expect(sendStore.draft(NEW)).toBe('');
    expect(Object.values({ ...sessionStorage }).join()).not.toContain('mine');
  });
});

describe('texts', () => {
  it('fixed failure sentences match exactly; a normal answer never does', () => {
    expect(answerFailure(FAILED)).toBe('failed');
    expect(answerFailure('  ')).toBe('failed');
    expect(answerFailure('البحث في محاضراتك غير متاح حاليًا. يرجى المحاولة مرة أخرى بعد قليل.')).toBe('search');
    expect(answerFailure('Searching your lectures is unavailable right now. Please try again in a moment.')).toBe('search');
    expect(answerFailure("Sorry, I can't help with that request.")).toBe('refused');
    expect(answerFailure("Your lectures don't cover this.")).toBeNull();
    expect(answerFailure(`He said: ${FAILED}`)).toBeNull();
    expect(answerFailure('constructor')).toBeNull();
  });
  it('titles: one line, cut at a word', () => {
    expect(titleFrom('  a\n b ')).toBe('a b');
    expect(titleFrom('word '.repeat(30))).toBe(`${'word '.repeat(12).trim()}…`);
    expect([...titleFrom('x'.repeat(100))]).toHaveLength(61);
  });
  it('an emoji counts as one character', () => {
    expect(questionLength('😀'.repeat(MAX_QUESTION))).toBe(MAX_QUESTION);
  });
});
