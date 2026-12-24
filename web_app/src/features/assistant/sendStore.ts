import type { QueryClient } from '@tanstack/react-query';
import { getSession, subscribeSessionEnded } from '../auth/session';
import { isApiError, type ApiError } from '../../shared/api/errors';
import { describeError, type ErrorText } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { createConversation, getConversation, sendMessage, type ChatMessage, type Conversation, type ConversationDetail } from './api';
import { answerFailure } from './failureTexts';
import { clearAssistantStorage, storageKey } from './storage';
import { collapse, titleFrom } from './text';

// Questions being sent, drafts, and what went wrong. At module level, so a send goes on when the
// student leaves the page, and kept in sessionStorage per student, so a reload recovers it.
//
// The backend has no idempotency: the same question sent twice is answered twice. A send can also
// fail here and succeed there (the gateway gives up after 60 s, the ChatBot saves the answer later).
// So a send ends in one of three ways:
//   - it answers: done;
//   - a clear refusal (4xx, or a 5xx with a ChatBot code): nothing was saved, the text goes back
//     to the composer at once;
//   - anything else: unknown. The history is read until it tells, and nothing is ever re-sent
//     without the student.
//
//   creating  the conversation is being created (key: NEW)
//   sending   the request is in flight
//   checking  outcome unknown, the question has not been seen in the history
//   waiting   the question is saved, its answer is not there yet
//   noAnswer  saved, but no answer within 3 min: "Check again" / "Ask again" (fills the composer)
//   notSent   60 s after the send a fresh read still has no question: "Send again" / "Edit"
//   unknown   the history could not be read for 3 min: "Check again"

/** The key of the conversation that does not exist yet (/assistant). */
export const NEW = 'new';

export type SendPhase = 'creating' | 'sending' | 'checking' | 'waiting' | 'noAnswer' | 'notSent' | 'unknown';

export interface PendingSend {
  /** Identifies this send: a late result of an older one is ignored. */
  readonly token: number;
  readonly content: string;
  /** When it was sent (epoch ms). */
  readonly sentAt: number;
  /** Message ids known before the send: the question is looked for among the others only. */
  readonly knownIds: readonly string[];
  readonly phase: SendPhase;
  /** The saved question, once seen in the history. */
  readonly questionId?: string;
  /** "Check again" or "Send again" is reading the history. */
  readonly rechecking?: boolean;
  /** That read failed. */
  readonly recheckFailed?: boolean;
}

export type RefusalReason = 'busy' | 'rate' | 'quota' | 'files' | 'gone';
export interface Refusal {
  readonly why: RefusalReason | ErrorText;
  /** The backend said when to try again (epoch ms): nothing is sent before that. */
  readonly until?: number;
}

interface Connection {
  queryClient: QueryClient;
  /** Tells the student about a conversation that is not on screen. */
  notify: (conversationId: string, outcome: 'answered' | 'problem') => void;
}

/** Changed only by tests. */
export const sendTiming = { pollMs: 5_000, confirmAfterMs: 60_000, giveUpMs: 180_000 };

const ACTIVE: ReadonlySet<SendPhase> = new Set<SendPhase>(['creating', 'sending', 'checking', 'waiting']);
/** An answer may still come: its conversation cannot be deleted and nothing else can be sent in it. */
export const isActive = (pending: PendingSend | undefined) => !!pending && ACTIVE.has(pending.phase);
/** The next question must wait. Not in noAnswer: that question is in the history, so nothing is lost. */
export const blocksSending = (pending: PendingSend | undefined) => !!pending && pending.phase !== 'noAnswer';

let owner: string | null = null;
let drafts = new Map<string, string>();
let pendings = new Map<string, PendingSend>();
let refusals = new Map<string, Refusal>();
/** Answers that stopped at the length limit (the history does not say so). */
let truncated = new Set<string>();
/** Answers that arrived while their conversation was on screen (they rise in, once). */
let arrived = new Set<string>();
let viewing: string | null = null;
let connection: Connection | null = null;
let stopListening: (() => void) | null = null;
let version = 0;
let nextToken = 1;
const polling = new Set<number>();
const listeners = new Set<() => void>();

function emit() {
  version += 1;
  save();
  for (const listener of listeners) listener();
}

// ---- Per student ---------------------------------------------------------------------------------

interface Saved {
  drafts: Array<[string, string]>;
  pendings: Array<[string, Omit<PendingSend, 'token' | 'rechecking' | 'recheckFailed'>]>;
  truncated: string[];
}

function save() {
  if (!owner) return;
  const savedDrafts = new Map(drafts);
  // Nothing was asked yet while the conversation is being created: after a reload it is a draft again.
  const creating = pendings.get(NEW);
  if (creating) savedDrafts.set(NEW, joinTexts(creating.content, drafts.get(NEW)));
  const data: Saved = {
    drafts: [...savedDrafts],
    pendings: [...pendings]
      .filter(([key]) => key !== NEW)
      .map(([key, { content, sentAt, knownIds, phase, questionId }]) => [key, { content, sentAt, knownIds, phase, questionId }]),
    truncated: [...truncated],
  };
  try {
    if (data.drafts.length + data.pendings.length + data.truncated.length === 0) sessionStorage.removeItem(storageKey(owner));
    else sessionStorage.setItem(storageKey(owner), JSON.stringify(data));
  } catch {
    // Storage full or blocked: everything still works until a reload.
  }
}

function load(userId: string) {
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey(userId)) ?? 'null') as Saved | null;
    if (!data) return;
    drafts = new Map(data.drafts);
    truncated = new Set(data.truncated);
    // The request died with the page: only the history can tell how it ended.
    pendings = new Map(data.pendings.map(([key, p]) => [key, { ...p, phase: p.phase === 'sending' ? 'checking' : p.phase, token: nextToken++ }]));
  } catch {
    clearAssistantStorage();
  }
}

function forget() {
  drafts = new Map();
  pendings = new Map();
  refusals = new Map();
  truncated = new Set();
  arrived = new Set();
}

/** Everything here belongs to one student: another one (or nobody) never sees it. */
function ensureOwner() {
  const userId = getSession()?.claims.userId ?? null;
  if (userId === owner) return;
  forget();
  owner = userId;
  version += 1;
  if (!userId) return;
  clearAssistantStorage(userId);
  load(userId);
  stopListening ??= subscribeSessionEnded(() => {
    forget();
    owner = null;
    clearAssistantStorage();
    emit();
  });
}

// ---- Changing state ------------------------------------------------------------------------------

/** Text that goes back to the composer never replaces what the student typed since. */
function joinTexts(returned: string, typed: string | undefined): string {
  if (!typed?.trim()) return returned;
  return collapse(typed).includes(collapse(returned)) ? typed : `${returned}\n\n${typed}`;
}

function giveBack(key: string, content: string) {
  drafts.set(key, joinTexts(content, drafts.get(key)));
}

/** This send, if it is still the one that counts. */
function current(key: string, token: number): PendingSend | undefined {
  ensureOwner();
  const pending = pendings.get(key);
  return pending?.token === token ? pending : undefined;
}

function change(key: string, token: number, changes: Partial<PendingSend>) {
  const pending = current(key, token);
  if (!pending) return;
  pendings.set(key, { ...pending, ...changes });
  emit();
}

const tell = (id: string, outcome: 'answered' | 'problem') => {
  if (viewing !== id) connection?.notify(id, outcome);
};

const detailKey = (id: string) => queryKeys.assistant.detail(id);

/** Writes the history into the cache. A read still in flight is older: it must not win. */
function showHistory(id: string, detail: ConversationDetail) {
  void connection?.queryClient.cancelQueries({ queryKey: detailKey(id) });
  connection?.queryClient.setQueryData<ConversationDetail>(detailKey(id), detail);
}

function answered(id: string, answer: ChatMessage) {
  pendings.delete(id);
  if (viewing === id) arrived.add(answer.message_id);
  emit();
  tell(id, answerFailure(answer.content) ? 'problem' : 'answered');
}

/** The conversation was deleted meanwhile: the question moves to a new one. */
function conversationGone(id: string, content: string) {
  pendings.delete(id);
  giveBack(NEW, joinTexts(content, drafts.get(id)));
  drafts.delete(id);
  setRefusal(NEW, { why: 'gone' });
  emit();
  void connection?.queryClient.invalidateQueries({ queryKey: queryKeys.assistant.list() });
  void connection?.queryClient.invalidateQueries({ queryKey: detailKey(id) });
  tell(id, 'problem');
}

// ---- Sending -------------------------------------------------------------------------------------

/** ChatBot codes that mean "nothing was saved". Other 5xx, timeouts and network errors say nothing. */
const REFUSED: Record<string, RefusalReason> = {
  llm_busy: 'busy',
  llm_unavailable: 'busy',
  rate_limited: 'rate',
  daily_quota_exceeded: 'quota',
  attachments_not_ready: 'files',
};

function refusalOf(error: unknown): Refusal | null {
  if (!isApiError(error)) return null;
  const known = error.code ? REFUSED[error.code] : undefined;
  if (!known && !isClientError(error)) return null;
  return { why: known ?? describeError(error), until: retryAt(error) };
}
/** From the seconds (right also when this device's clock is wrong), else from the quota's reset time. */
function retryAt(error: ApiError): number | undefined {
  if (error.retryAfterSeconds) return Date.now() + error.retryAfterSeconds * 1000;
  const resetsAt = Date.parse((error.body as { quota?: { resets_at?: string } } | undefined)?.quota?.resets_at ?? '');
  return resetsAt > Date.now() ? resetsAt : undefined;
}
const mustWait = (refusal: Refusal | undefined) => !!refusal?.until && Date.now() < refusal.until;

/** The notice goes by itself when its time is up. */
function setRefusal(key: string, refusal: Refusal) {
  refusals.set(key, refusal);
  if (!refusal.until) return;
  setTimeout(() => {
    if (refusals.get(key) !== refusal) return;
    refusals.delete(key);
    emit();
  }, refusal.until - Date.now());
}
const isClientError = (error: ApiError) => error.status >= 400 && error.status < 500;

async function dispatch(id: string, token: number, content: string) {
  try {
    const response = await sendMessage(id, content);
    if (!current(id, token)) return;
    if (response.warnings?.includes('answer_truncated')) truncated.add(response.assistant_message.message_id);
    const both = [response.user_message, response.assistant_message];
    const cached = connection?.queryClient.getQueryData<ConversationDetail>(detailKey(id));
    if (cached) {
      const isNew = (m: ChatMessage) => both.every((b) => b.message_id !== m.message_id);
      showHistory(id, { ...cached, messages: [...cached.messages.filter(isNew), ...both] });
    } else {
      void connection?.queryClient.invalidateQueries({ queryKey: detailKey(id) });
    }
    answered(id, response.assistant_message);
  } catch (error) {
    if (!current(id, token)) return;
    if (isApiError(error) && error.status === 404) return conversationGone(id, content);
    const refusal = refusalOf(error);
    if (!refusal) {
      change(id, token, { phase: current(id, token)?.questionId ? 'waiting' : 'checking' });
      return void poll(id, token);
    }
    pendings.delete(id);
    giveBack(id, content);
    setRefusal(id, refusal);
    emit();
    tell(id, 'problem');
  }
}

function begin(id: string, content: string, knownIds: readonly string[]) {
  const token = nextToken++;
  pendings.set(id, { token, content, sentAt: Date.now(), knownIds, phase: 'sending' });
  refusals.delete(id);
  emit();
  void dispatch(id, token, content);
}

// ---- Finding out how it ended ----------------------------------------------------------------------

/**
 * The question is a user message whose id was not known before the send (never matched by text
 * alone: the same question may have been asked before). Its text must be ours too: another tab can
 * ask in the same conversation. The answer is the next assistant message.
 */
export function findExchange(messages: readonly ChatMessage[], pending: Pick<PendingSend, 'content' | 'knownIds'>) {
  const known = new Set(pending.knownIds);
  const text = collapse(pending.content);
  const at = messages.findIndex((m) => m.role === 'user' && !known.has(m.message_id) && collapse(m.content) === text);
  if (at < 0) return { question: undefined, answer: undefined };
  return { question: messages[at], answer: messages.slice(at + 1).find((m) => m.role === 'assistant') };
}

/** `readAt`: when the read of `detail` started. */
function settle(id: string, pending: PendingSend, detail: ConversationDetail, readAt: number) {
  const { question, answer } = findExchange(detail.messages, pending);
  const age = readAt - pending.sentAt;
  // The request itself is still running: it will bring the answer (and its warnings).
  if (pending.phase === 'sending') {
    if (question && !pending.questionId) change(id, pending.token, { questionId: question.message_id });
    return;
  }
  showHistory(id, detail);
  if (answer) return answered(id, answer);
  const phase: SendPhase = question
    ? age >= sendTiming.giveUpMs
      ? 'noAnswer'
      : 'waiting'
    : age >= sendTiming.confirmAfterMs
      ? 'notSent'
      : 'checking';
  change(id, pending.token, { phase, questionId: question?.message_id, rechecking: false, recheckFailed: false });
  if (isActive(pending) && !ACTIVE.has(phase)) tell(id, 'problem');
}

/** One read of the history. False when it failed. */
async function check(id: string, token: number): Promise<boolean> {
  const readAt = Date.now();
  try {
    const detail = await getConversation(id);
    const pending = current(id, token);
    if (pending) settle(id, pending, detail, readAt);
    return true;
  } catch (error) {
    const pending = current(id, token);
    if (pending && isApiError(error) && error.status === 404) {
      conversationGone(id, pending.content);
      return true;
    }
    return false;
  }
}

async function poll(id: string, token: number) {
  if (polling.has(token)) return;
  polling.add(token);
  try {
    while (isActive(current(id, token))) {
      const read = await check(id, token);
      const pending = current(id, token);
      if (!pending) return;
      if (!read && Date.now() - pending.sentAt >= sendTiming.giveUpMs) {
        change(id, token, { phase: pending.questionId ? 'noAnswer' : 'unknown' });
        tell(id, 'problem');
      }
      if (isActive(current(id, token))) await new Promise((resolve) => setTimeout(resolve, sendTiming.pollMs));
    }
  } finally {
    polling.delete(token);
  }
}

async function recheck(id: string): Promise<PendingSend | undefined> {
  const pending = pendings.get(id);
  if (!pending || pending.rechecking || isActive(pending)) return undefined;
  change(id, pending.token, { rechecking: true, recheckFailed: false });
  const read = await check(id, pending.token);
  if (!read) change(id, pending.token, { rechecking: false, recheckFailed: true });
  const after = current(id, pending.token);
  if (isActive(after)) void poll(id, pending.token);
  return read ? after : undefined;
}

// ---- What the page uses --------------------------------------------------------------------------

export const sendStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getVersion() {
    ensureOwner();
    return version;
  },

  /** Called by the page. Continues what a reload interrupted. */
  connect(next: Connection) {
    connection = next;
    ensureOwner();
    for (const [id, pending] of pendings) if (pending.phase === 'checking' || pending.phase === 'waiting') void poll(id, pending.token);
  },

  /** This conversation is on screen: its answer is shown there, without a toast. */
  view(id: string) {
    viewing = id;
    return () => {
      if (viewing === id) viewing = null;
      arrived = new Set();
    };
  },

  isViewing: (id: string) => viewing === id,

  draft: (key: string) => drafts.get(key) ?? '',
  setDraft(key: string, text: string) {
    ensureOwner();
    if (text) drafts.set(key, text);
    else drafts.delete(key);
    if (!mustWait(refusals.get(key))) refusals.delete(key); // it was about the text before this change
    emit();
  },
  /** "Ask again", "Edit": the text goes to the composer; nothing is sent. */
  giveBack(key: string, content: string) {
    giveBack(key, content);
    emit();
  },

  pending: (key: string) => pendings.get(key),
  refusal: (key: string) => refusals.get(key),
  isTruncated: (messageId: string) => truncated.has(messageId),
  hasArrived: (messageId: string) => arrived.has(messageId),

  /** Sends a question in an existing conversation. `known`: its messages on screen now. */
  send(id: string, content: string, known: readonly ChatMessage[]) {
    ensureOwner();
    if (blocksSending(pendings.get(id)) || mustWait(refusals.get(id))) return; // also a double click: this runs before any render
    drafts.delete(id);
    begin(id, content.trim(), known.map((m) => m.message_id));
  },

  /**
   * The first question: creates the conversation, then sends. `onCreated` opens the conversation; it
   * is called only if the student is still on the new conversation's page. If the send then fails,
   * the conversation exists and later tries use it.
   */
  async sendFirst(text: string, onCreated: (id: string) => void) {
    ensureOwner();
    if (pendings.has(NEW) || mustWait(refusals.get(NEW))) return;
    const content = text.trim();
    const token = nextToken++;
    drafts.delete(NEW);
    refusals.delete(NEW);
    pendings.set(NEW, { token, content, sentAt: Date.now(), knownIds: [], phase: 'creating' });
    emit();
    let session: Conversation;
    try {
      session = await createConversation(titleFrom(content));
    } catch (error) {
      if (!current(NEW, token)) return;
      pendings.delete(NEW);
      giveBack(NEW, content);
      setRefusal(NEW, { why: describeError(error), until: isApiError(error) ? retryAt(error) : undefined });
      emit();
      tell(NEW, 'problem');
      return;
    }
    if (!current(NEW, token)) return;
    const id = session.session_id;
    const queryClient = connection?.queryClient;
    queryClient?.setQueryData<ConversationDetail>(detailKey(id), { session, messages: [] });
    queryClient?.setQueryData<Conversation[]>(queryKeys.assistant.list(), (old) => old && [session, ...old.filter((c) => c.session_id !== id)]);
    void queryClient?.invalidateQueries({ queryKey: queryKeys.assistant.list() });
    // What was typed meanwhile is the next question of this conversation.
    const typed = drafts.get(NEW);
    pendings.delete(NEW);
    drafts.delete(NEW);
    if (typed) drafts.set(id, typed);
    begin(id, content, []);
    if (viewing !== NEW) return; // the student went elsewhere: a toast tells when the answer is there
    viewing = id;
    onCreated(id);
  },

  /** "Check again". */
  checkAgain: (id: string) => void recheck(id),

  /** "Send again": only after one more read that still does not have the question. */
  async sendAgain(id: string) {
    const pending = await recheck(id);
    if (pending?.phase !== 'notSent') return;
    const messages = connection?.queryClient.getQueryData<ConversationDetail>(detailKey(id))?.messages ?? [];
    begin(id, pending.content, messages.map((m) => m.message_id));
  },

  /** "Edit": the question that did not arrive goes back to the composer. */
  edit(id: string) {
    const pending = pendings.get(id);
    if (pending?.phase !== 'notSent') return;
    pendings.delete(id);
    giveBack(id, pending.content);
    emit();
  },

  /**
   * The page read this conversation. A question at its end without an answer is one that is being
   * answered (asked in another tab, or before this tab was closed) or was never answered.
   */
  observe(id: string, detail: ConversationDetail, readAt: number) {
    ensureOwner();
    const pending = pendings.get(id);
    if (pending) {
      settle(id, pending, detail, readAt);
      return;
    }
    const last = detail.messages.at(-1);
    if (last?.role !== 'user') return;
    const token = nextToken++;
    const sentAt = Math.min(Date.parse(last.created_at) || 0, readAt);
    pendings.set(id, {
      token,
      content: last.content,
      sentAt,
      knownIds: detail.messages.slice(0, -1).map((m) => m.message_id),
      phase: readAt - sentAt >= sendTiming.giveUpMs ? 'noAnswer' : 'waiting',
      questionId: last.message_id,
    });
    emit();
    if (isActive(pendings.get(id))) setTimeout(() => void poll(id, token), sendTiming.pollMs);
  },

  /** The conversation was deleted. */
  drop(id: string) {
    pendings.delete(id);
    drafts.delete(id);
    refusals.delete(id);
    emit();
  },

  /** Test helper. */
  reset() {
    forget();
    owner = null;
    viewing = null;
    connection = null;
    stopListening?.();
    stopListening = null;
  },
};
