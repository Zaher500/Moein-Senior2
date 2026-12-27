import type { QueryClient } from '@tanstack/react-query';
import { getSession, subscribeSessionEnded } from '../auth/session';
import { isApiError, type ApiError } from '../../shared/api/errors';
import { describeError, type ErrorText } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { createConversation, getConversation, sendMessage, type ChatMessage, type Conversation, type ConversationDetail, type Quota } from './api';
import { answerFailure } from './failureTexts';
import { canRetry, filesInHistory, inspect, withRightEnding, MAX_FILES, type ChatFile, type FileFailure, type NotAdded } from './files';
import { clearAssistantStorage, storageKey } from './storage';
import { collapse, titleFrom } from './text';
import { readState, upload } from './uploads';

// Questions being sent, drafts, and what went wrong. At module level, so a send goes on when the
// student leaves the page, and kept in sessionStorage per student, so a reload recovers it.
//
// The backend has no idempotency: the same question sent twice is answered twice. A send can also
// fail here and succeed there (the gateway gives up after 60 s, the ChatBot saves the answer later).
// So a send ends in one of four ways:
//   - it answers: done;
//   - a clear refusal (4xx, or a 5xx with a ChatBot code): nothing was saved, the text goes back
//     to the composer at once;
//   - the server itself failed (`ended`): no answer will come. One read of the history tells if the
//     question was saved: "noAnswer" if it was, "notSent" if not, at once;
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
//
// A question with files is asked only when Moein can read all of them. Until Send they wait beside
// the message box (an uploaded file cannot be taken back); then, before "sending":
//   uploading    one file after another
//   preparing    the backend checks them; it refuses every question until it is done
//   fileProblem  one of them failed: another file, the same one again, or without it
//   stuck        not ready after 15 min: "Check again" / "Start a new conversation"
// Nothing says which files a conversation has, so a file whose upload lost its answer is never sent
// again without telling the student. The files themselves are in memory only: after a reload the
// ids of the uploaded ones are enough to go on, and the others must be chosen again.

/** The key of the conversation that does not exist yet (/assistant). */
export const NEW = 'new';

export type SendPhase = 'creating' | 'uploading' | 'preparing' | 'fileProblem' | 'stuck' | 'sending' | 'checking' | 'waiting' | 'noAnswer' | 'notSent' | 'unknown';

export interface PendingSend {
  /** Identifies this send: a late result of an older one is ignored. */
  readonly token: number;
  readonly content: string;
  /** When it was sent, or when the present step with its files began (epoch ms). */
  readonly sentAt: number;
  readonly files?: readonly ChatFile[];
  /** Of the file being uploaded. */
  readonly percent?: number;
  /** The last look at a file being prepared got no answer. */
  readonly offline?: boolean;
  /** Message ids known before the send: the question is looked for among the others only. */
  readonly knownIds: readonly string[];
  readonly phase: SendPhase;
  /** The saved question, once seen in the history. */
  readonly questionId?: string;
  /** The server failed then (epoch ms): what a later read of the history says is final. */
  readonly ended?: number;
  /** "Check again" or "Send again" is reading the history. */
  readonly rechecking?: boolean;
  /** That read failed. */
  readonly recheckFailed?: boolean;
}

export type RefusalReason = 'busy' | 'rate' | 'quota' | 'uploads' | 'gone';
export interface Refusal {
  readonly why: RefusalReason | ErrorText;
  /** The backend said when to try again (epoch ms): nothing is sent before that. */
  readonly until?: number;
}

export interface FileNote {
  readonly name: string;
  readonly why: NotAdded;
}
/** Files a reload has lost. `maybe`: one of them may have arrived. */
export interface LostFiles {
  readonly names: readonly string[];
  readonly maybe: boolean;
}

interface Connection {
  queryClient: QueryClient;
  /** Tells the student about a conversation that is not on screen. */
  notify: (conversationId: string, outcome: 'answered' | 'problem') => void;
}

/** Changed only by tests. */
export const sendTiming = { pollMs: 5_000, confirmAfterMs: 60_000, giveUpMs: 180_000 };
export const fileTiming = { pollMs: 2_000, slowAfterMs: 120_000, stuckAfterMs: 900_000 };

const ACTIVE: ReadonlySet<SendPhase> = new Set<SendPhase>(['creating', 'uploading', 'preparing', 'sending', 'checking', 'waiting']);
/** The question itself has not been sent yet. */
const BEFORE_ASKING: ReadonlySet<SendPhase> = new Set<SendPhase>(['creating', 'uploading', 'preparing', 'fileProblem', 'stuck']);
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
/** Answers whose search in the lectures failed, all of it or a part (the history does not say so). */
let searchFailed = new Set<string>();
/** Answers that arrived while their conversation was on screen (they rise in, once). */
let arrived = new Set<string>();
/** Files waiting beside the message box. */
let trays = new Map<string, readonly ChatFile[]>();
/** Why files were not added, until the next change. */
let notes = new Map<string, readonly FileNote[]>();
let lost = new Map<string, LostFiles>();
/** Ids of the files in each conversation, as far as this tab knows. */
let attached = new Map<string, readonly string[]>();
/** The files each question was asked with, by message id (the backend does not keep this). */
let asked = new Map<string, readonly ChatFile[]>();
let quota: Quota | null = null;
/** Conversations whose answers count toward the daily limit: those that have returned it. */
let metered = new Set<string>();
/** The files themselves, by ChatFile.key. */
let blobs = new Map<string, File>();
let uploads = new Set<AbortController>();
const preparing = new Set<number>();
let nextFile = 1;
let viewing: string | null = null;
let connection: Connection | null = null;
let stopListening: (() => void) | null = null;
let version = 0;
let nextToken = 1;
const polling = new Set<number>();
const listeners = new Set<() => void>();

function emit(changesStorage = true) {
  version += 1;
  if (changesStorage) save();
  for (const listener of listeners) listener();
}

// ---- Per student ---------------------------------------------------------------------------------

interface Saved {
  drafts: Array<[string, string]>;
  pendings: Array<[string, Omit<PendingSend, 'token' | 'rechecking' | 'recheckFailed'>]>;
  truncated: string[];
  searchFailed?: string[];
  trays?: Array<[string, readonly ChatFile[]]>;
  lost?: Array<[string, LostFiles]>;
  attached?: Array<[string, readonly string[]]>;
  asked?: Array<[string, readonly ChatFile[]]>;
  quota?: Quota | null;
  metered?: string[];
}

function save() {
  if (!owner) return;
  const savedDrafts = new Map(drafts);
  // Nothing was asked yet while the conversation is being created: after a reload it is a draft again.
  const creating = pendings.get(NEW);
  if (creating) savedDrafts.set(NEW, joinTexts(creating.content, drafts.get(NEW)));
  const savedTrays = new Map(trays);
  if (creating?.files) savedTrays.set(NEW, [...creating.files, ...(trays.get(NEW) ?? [])]);
  const data: Saved = {
    drafts: [...savedDrafts],
    pendings: [...pendings]
      .filter(([key]) => key !== NEW)
      .map(([key, { content, sentAt, knownIds, phase, questionId, ended, files }]) => [key, { content, sentAt, knownIds, phase, questionId, ended, files }]),
    truncated: [...truncated],
    searchFailed: [...searchFailed],
    trays: [...savedTrays],
    lost: [...lost],
    attached: [...attached],
    asked: [...asked],
    metered: [...metered],
  };
  try {
    if (Object.values(data).every((entries: unknown[]) => entries.length === 0)) sessionStorage.removeItem(storageKey(owner));
    else sessionStorage.setItem(storageKey(owner), JSON.stringify({ ...data, quota }));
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
    searchFailed = new Set(data.searchFailed);
    // The request died with the page: only the history can tell how it ended.
    pendings = new Map(data.pendings.map(([key, p]) => [key, { ...p, phase: p.phase === 'sending' ? 'checking' : p.phase, token: nextToken++ }]));
    lost = new Map(data.lost);
    attached = new Map(data.attached);
    asked = new Map(data.asked);
    metered = new Set(data.metered);
    quota = data.quota ?? null;
    for (const [key, files] of data.trays ?? []) putBack(key, files);
    for (const [key, pending] of [...pendings]) {
      if (pending.phase !== 'uploading' && pending.phase !== 'fileProblem') continue;
      if (pending.files?.some((f) => !f.id && (!f.why || canRetry(f.why)))) comeBack(key, pending);
      else if (pending.phase === 'uploading') pendings.set(key, { ...pending, phase: 'preparing' });
    }
  } catch {
    clearAssistantStorage();
  }
}

function forget() {
  drafts = new Map();
  pendings = new Map();
  refusals = new Map();
  truncated = new Set();
  searchFailed = new Set();
  arrived = new Set();
  trays = new Map();
  notes = new Map();
  lost = new Map();
  attached = new Map();
  asked = new Map();
  metered = new Set();
  quota = null;
  blobs = new Map();
  for (const running of uploads) running.abort();
  uploads = new Set();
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

/** Files back beside the message box. One that is in the conversation stays there; one a reload has lost can only be named. */
function putBack(key: string, files: readonly ChatFile[]) {
  const kept = files.filter((f) => !f.other && (!f.why || canRetry(f.why)));
  const here = kept.filter((f) => f.id || blobs.has(f.key)).map(({ key, name, size, kind, thumb, id, ready }): ChatFile => ({ key, name, size, kind, thumb, id, ready }));
  const gone = kept.filter((f) => !f.id && !blobs.has(f.key));
  const waiting = trays.get(key) ?? [];
  if (here.length > 0) trays.set(key, [...here, ...waiting.filter((f) => here.every((h) => h.key !== f.key))]);
  if (gone.length === 0) return;
  const before = lost.get(key);
  lost.set(key, { names: [...(before?.names ?? []), ...gone.map((f) => f.name)], maybe: !!before?.maybe || gone.some((f) => f.maybe || f.why === 'unknown') });
}

/** Not asked: the question and its files go back to the message box. */
function comeBack(key: string, { content, files = [] }: PendingSend) {
  pendings.delete(key);
  giveBack(key, content);
  putBack(key, files);
}

/** This send, if it is still the one that counts. */
function current(key: string, token: number): PendingSend | undefined {
  ensureOwner();
  const pending = pendings.get(key);
  return pending?.token === token ? pending : undefined;
}

function change(key: string, token: number, changes: Partial<PendingSend>, changesStorage?: boolean) {
  const pending = current(key, token);
  if (!pending) return;
  pendings.set(key, { ...pending, ...changes });
  emit(changesStorage);
}

function changeFile(key: string, token: number, fileKey: string, changes: Partial<ChatFile>) {
  const files = current(key, token)?.files?.map((f) => (f.key === fileKey ? { ...f, ...changes } : f));
  change(key, token, { files });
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

function answered(id: string, answer: ChatMessage, questionId: string) {
  const files = pendings.get(id)?.files?.filter((f) => !f.other) ?? [];
  if (files.length > 0) asked.set(questionId, files);
  for (const file of files) blobs.delete(file.key);
  pendings.delete(id);
  if (viewing === id) arrived.add(answer.message_id);
  emit();
  tell(id, answerFailure(answer.content) ? 'problem' : 'answered');
}

/** The conversation was deleted meanwhile: the question moves to a new one. */
function conversationGone(id: string, content: string) {
  moveToNew(id, content);
  setRefusal(NEW, { why: 'gone' });
  emit();
  void connection?.queryClient.invalidateQueries({ queryKey: queryKeys.assistant.list() });
  void connection?.queryClient.invalidateQueries({ queryKey: detailKey(id) });
  tell(id, 'problem');
}

/** The question, its files and what was typed since, for a new conversation. Files uploaded to the old one must be uploaded again. */
function moveToNew(id: string, content: string) {
  const files = [...(pendings.get(id)?.files ?? []), ...(trays.get(id) ?? [])];
  pendings.delete(id);
  giveBack(NEW, joinTexts(content, drafts.get(id)));
  putBack(NEW, files.map((f) => ({ ...f, id: undefined, ready: undefined, maybe: undefined, why: f.why === 'limit' ? undefined : f.why })));
  drafts.delete(id);
  trays.delete(id);
  lost.delete(id);
  notes.delete(id);
}

// ---- Files ---------------------------------------------------------------------------------------

/** How many of the three places of a conversation are taken. */
function placesTaken(key: string): number {
  const messages = connection?.queryClient.getQueryData<ConversationDetail>(detailKey(key))?.messages ?? [];
  const inside = new Set([...(attached.get(key) ?? []), ...filesInHistory(messages)]);
  const waiting = [...(pendings.get(key)?.files ?? []).filter((f) => !f.why), ...(trays.get(key) ?? [])].filter((f) => !f.id);
  return inside.size + waiting.length;
}

function fileFailed(id: string, token: number, fileKey: string, why: FileFailure) {
  changeFile(id, token, fileKey, { why, id: undefined, maybe: why === 'unknown' || undefined });
  change(id, token, { phase: 'fileProblem', percent: undefined, offline: false, rechecking: false });
  tell(id, 'problem');
}

/** False when the question cannot go on. */
async function uploadAll(id: string, token: number): Promise<boolean> {
  for (;;) {
    const file = current(id, token)?.files?.find((f) => !f.id);
    if (!file) return !!current(id, token);
    const blob = blobs.get(file.key);
    if (!blob) {
      fileFailed(id, token, file.key, 'unreadable');
      return false;
    }
    change(id, token, { phase: 'uploading', percent: 0, sentAt: Date.now() });
    const running = new AbortController();
    uploads.add(running);
    const result = await upload(id, blob, {
      signal: running.signal,
      onPercent: (percent) => current(id, token)?.percent !== percent && change(id, token, { percent }, false),
      onSent: () => changeFile(id, token, file.key, { maybe: true }),
    });
    uploads.delete(running);
    const pending = current(id, token);
    if (!pending) return false;
    if (result.end === 'saved') {
      attached.set(id, [...(attached.get(id) ?? []), result.saved.attachment_id]);
      changeFile(id, token, file.key, { id: result.saved.attachment_id, ready: result.saved.status === 'ready', maybe: undefined });
      continue;
    }
    if (result.end === 'gone') conversationGone(id, pending.content);
    else if (result.end === 'failed') fileFailed(id, token, file.key, result.why);
    else {
      comeBack(id, { ...pending, files: pending.files?.map((f) => ({ ...f, maybe: undefined })) });
      setRefusal(id, { why: 'uploads', until: retryAt(result.error) ?? Date.now() + 3_600_000 });
      emit();
      tell(id, 'problem');
    }
    return false;
  }
}

/** Looks at the files being prepared until all are ready. False when the question cannot go on. */
async function waitUntilReady(id: string, token: number): Promise<boolean> {
  const waitingFor = () => current(id, token)?.files?.filter((f) => !f.ready) ?? [];
  if (waitingFor().length > 0 && current(id, token)?.phase === 'uploading') change(id, token, { phase: 'preparing', sentAt: Date.now() });
  while (waitingFor().length > 0) {
    let offline = false;
    for (const file of waitingFor()) {
      const result = await readState(id, file.id!);
      const pending = current(id, token);
      if (!pending) return false;
      if (result.state === 'gone') {
        conversationGone(id, pending.content);
        return false;
      }
      if (result.state === 'ready') changeFile(id, token, file.key, { ready: true });
      else if (result.state === 'offline') offline = true;
      else if (result.state !== 'waiting') {
        // It no longer blocks the conversation, and no longer counts.
        attached.set(id, (attached.get(id) ?? []).filter((other) => other !== file.id));
        if (!file.other) {
          fileFailed(id, token, file.key, (result.state === 'failed' && result.why) || 'unreadable');
          return false;
        }
        change(id, token, { files: pending.files?.filter((f) => f.key !== file.key) });
      }
    }
    if (waitingFor().length === 0) break;
    const pending = current(id, token)!;
    if (Date.now() - pending.sentAt >= fileTiming.stuckAfterMs) {
      change(id, token, { phase: 'stuck', rechecking: false, recheckFailed: offline && pending.phase === 'stuck' });
      if (pending.phase !== 'stuck') tell(id, 'problem');
      return false;
    }
    if (!!pending.offline !== offline) change(id, token, { offline });
    await new Promise((resolve) => setTimeout(resolve, fileTiming.pollMs));
  }
  return !!current(id, token);
}

/** Uploads what is not there yet, waits until Moein can read all of it, then asks. */
async function prepare(id: string, token: number) {
  if (preparing.has(token)) return;
  preparing.add(token);
  try {
    if (!(await uploadAll(id, token)) || !(await waitUntilReady(id, token))) return;
  } finally {
    preparing.delete(token);
  }
  change(id, token, { phase: 'sending', sentAt: Date.now(), percent: undefined, offline: undefined, rechecking: false });
  void dispatch(id, token, current(id, token)!.content);
}

/** The conversation has files that are not ready, maybe ones this tab does not know (an upload that lost its answer). */
function waitForBlocking(id: string, token: number, error: unknown): boolean {
  const pending = current(id, token);
  const ids = isApiError(error) && error.code === 'attachments_not_ready' ? (error.body as { attachment_ids?: unknown }).attachment_ids : null;
  if (!pending || !Array.isArray(ids) || ids.length === 0) return false;
  const files = (pending.files ?? []).map((f) => (ids.includes(f.id) ? { ...f, ready: false } : f));
  for (const fileId of ids.map(String)) {
    if (files.every((f) => f.id !== fileId)) files.push({ key: fileId, id: fileId, name: '', size: 0, kind: 'pdf', ready: false, other: true });
  }
  attached.set(id, [...new Set([...(attached.get(id) ?? []), ...ids.map(String)])]);
  change(id, token, { phase: 'preparing', sentAt: Date.now(), files });
  void prepare(id, token);
  return true;
}

// ---- Sending -------------------------------------------------------------------------------------

/** ChatBot codes that mean "nothing was saved". Other 5xx, timeouts and network errors say nothing. */
const REFUSED: Record<string, RefusalReason> = {
  llm_busy: 'busy',
  llm_unavailable: 'busy',
  rate_limited: 'rate',
  daily_quota_exceeded: 'quota',
};

/**
 * The ChatBot crashed: a 500 that is Django's own error page, which the gateway passes on. The gateway
 * gives up waiting with a 500 too, but in JSON ("Gateway error: …"), and then the ChatBot goes on.
 */
const serverFailed = (error: unknown) => isApiError(error) && error.status === 500 && !error.message.startsWith('Gateway error');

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
/** Too many uploads only matters while there is a file to upload. */
const refusalNow = (key: string) => {
  const refusal = refusals.get(key);
  return refusal?.why === 'uploads' && !trays.get(key)?.some((f) => !f.id) ? undefined : refusal;
};
const mustWait = (key: string) => (refusalNow(key)?.until ?? 0) > Date.now();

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
    if (response.warnings?.includes('course_search_unavailable')) searchFailed.add(response.assistant_message.message_id);
    if (response.quota !== undefined) {
      quota = response.quota;
      metered.add(id);
    }
    const both = [response.user_message, response.assistant_message];
    const cached = connection?.queryClient.getQueryData<ConversationDetail>(detailKey(id));
    if (cached) {
      const isNew = (m: ChatMessage) => both.every((b) => b.message_id !== m.message_id);
      showHistory(id, { ...cached, messages: [...cached.messages.filter(isNew), ...both] });
    } else {
      void connection?.queryClient.invalidateQueries({ queryKey: detailKey(id) });
    }
    answered(id, response.assistant_message, response.user_message.message_id);
  } catch (error) {
    if (!current(id, token)) return;
    if (isApiError(error) && error.status === 404) return conversationGone(id, content);
    if (waitForBlocking(id, token, error)) return;
    const refusal = refusalOf(error);
    if (!refusal) {
      const ended = serverFailed(error) ? Date.now() : undefined;
      change(id, token, { phase: ended || current(id, token)?.questionId ? 'waiting' : 'checking', ended });
      return void poll(id, token);
    }
    comeBack(id, current(id, token)!);
    setRefusal(id, refusal);
    emit();
    tell(id, 'problem');
  }
}

function begin(id: string, content: string, knownIds: readonly string[], files: readonly ChatFile[] = []) {
  const token = nextToken++;
  const phase = files.some((f) => !f.id) ? 'uploading' : files.some((f) => !f.ready) ? 'preparing' : 'sending';
  pendings.set(id, { token, content, sentAt: Date.now(), knownIds, phase, files });
  refusals.delete(id);
  notes.delete(id);
  lost.delete(id);
  emit();
  void (phase === 'sending' ? dispatch(id, token, content) : prepare(id, token));
}

function takeTray(key: string) {
  const files = trays.get(key) ?? [];
  trays.delete(key);
  return files;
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
  if (BEFORE_ASKING.has(pending.phase)) return;
  // The request itself is still running: it will bring the answer (and its warnings).
  if (pending.phase === 'sending') {
    if (question && !pending.questionId) change(id, pending.token, { questionId: question.message_id });
    return;
  }
  const { ended } = pending;
  if (ended && readAt < ended) return; // read before the server had finished
  showHistory(id, detail);
  if (answer) return answered(id, answer, question.message_id);
  const phase: SendPhase = question
    ? ended || age >= sendTiming.giveUpMs
      ? 'noAnswer'
      : 'waiting'
    : ended || age >= sendTiming.confirmAfterMs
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
  if (!pending || pending.rechecking || isActive(pending) || BEFORE_ASKING.has(pending.phase)) return undefined;
  change(id, pending.token, { rechecking: true, recheckFailed: false });
  const read = await check(id, pending.token);
  if (!read) change(id, pending.token, { rechecking: false, recheckFailed: true });
  const after = current(id, pending.token);
  if (isActive(after)) void poll(id, pending.token);
  return read ? after : undefined;
}

// ---- What the page uses --------------------------------------------------------------------------

const NONE: readonly never[] = [];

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
    for (const [id, pending] of pendings) {
      if (pending.phase === 'checking' || pending.phase === 'waiting') void poll(id, pending.token);
      if (pending.phase === 'preparing') void prepare(id, pending.token);
    }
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
    if (!mustWait(key)) refusals.delete(key); // it was about the text before this change
    emit();
  },
  // Files waiting beside the message box.
  tray: (key: string): readonly ChatFile[] => trays.get(key) ?? NONE,
  notes: (key: string): readonly FileNote[] => notes.get(key) ?? NONE,
  lost: (key: string) => lost.get(key),
  /** Checked first; what cannot be sent is not added, and says why. The names of the others. */
  async addFiles(key: string, files: readonly File[]): Promise<string[]> {
    ensureOwner();
    const student = owner;
    const checked = await Promise.all(files.map(async (given) => ({ given, file: await withRightEnding(given), result: await inspect(given) })));
    const names: string[] = [];
    if (owner !== student) return names;
    const problems: FileNote[] = [];
    for (const { given, file, result } of checked) {
      const tray = trays.get(key) ?? [];
      const twice = tray.some((f) => {
        const other = blobs.get(f.key);
        return other?.name === file.name && other.size === file.size && other.lastModified === file.lastModified;
      });
      if (twice) continue;
      if (typeof result === 'string') problems.push({ name: given.name, why: result });
      else if (placesTaken(key) >= MAX_FILES) problems.push({ name: file.name, why: 'count' });
      else {
        const added: ChatFile = { key: `${Date.now()}-${nextFile++}`, name: file.name, size: file.size, ...result };
        blobs.set(added.key, file);
        names.push(file.name);
        trays.set(key, [...tray, added]);
        lost.delete(key);
      }
    }
    if (problems.length > 0) notes.set(key, problems);
    else notes.delete(key);
    emit();
    return names;
  },
  removeFile(key: string, fileKey: string) {
    trays.set(key, (trays.get(key) ?? []).filter((f) => f.key !== fileKey));
    if (trays.get(key)?.length === 0) trays.delete(key);
    blobs.delete(fileKey);
    notes.delete(key);
    emit();
  },
  dismissNotes(key: string) {
    notes.delete(key);
    lost.delete(key);
    emit();
  },
  /** The files a question was asked with. */
  filesOf: (messageId: string) => asked.get(messageId),
  /** Only in a conversation whose answers count, and only while the backend's numbers still hold. */
  quota: (key: string) => (metered.has(key) && quota?.limit && quota.remaining !== null && Date.parse(quota.resets_at) > Date.now() ? { left: Math.min(1, quota.remaining / quota.limit), resetsAt: Date.parse(quota.resets_at) } : null),

  /** "Ask again", "Edit": the text goes to the composer; nothing is sent. */
  giveBack(key: string, content: string) {
    giveBack(key, content);
    emit();
  },

  pending: (key: string) => pendings.get(key),
  refusal: refusalNow,
  isTruncated: (messageId: string) => truncated.has(messageId),
  searchFailed: (messageId: string) => searchFailed.has(messageId),
  hasArrived: (messageId: string) => arrived.has(messageId),

  /** Sends a question in an existing conversation. `known`: its messages on screen now. */
  send(id: string, content: string, known: readonly ChatMessage[]) {
    ensureOwner();
    if (blocksSending(pendings.get(id)) || mustWait(id)) return; // also a double click: this runs before any render
    drafts.delete(id);
    begin(id, content.trim(), known.map((m) => m.message_id), takeTray(id));
  },

  /**
   * The first question: creates the conversation, then sends. `onCreated` opens the conversation; it
   * is called only if the student is still on the new conversation's page. If the send then fails,
   * the conversation exists and later tries use it.
   */
  async sendFirst(text: string, onCreated: (id: string) => void) {
    ensureOwner();
    if (pendings.has(NEW) || mustWait(NEW)) return;
    const content = text.trim();
    const token = nextToken++;
    drafts.delete(NEW);
    refusals.delete(NEW);
    notes.delete(NEW);
    lost.delete(NEW);
    pendings.set(NEW, { token, content, sentAt: Date.now(), knownIds: [], phase: 'creating', files: takeTray(NEW) });
    emit();
    let session: Conversation;
    try {
      session = await createConversation(titleFrom(content));
    } catch (error) {
      const pending = current(NEW, token);
      if (!pending) return;
      comeBack(NEW, pending);
      setRefusal(NEW, { why: describeError(error), until: isApiError(error) ? retryAt(error) : undefined });
      emit();
      tell(NEW, 'problem');
      return;
    }
    const files = current(NEW, token)?.files;
    if (!files) return;
    const id = session.session_id;
    const queryClient = connection?.queryClient;
    queryClient?.setQueryData<ConversationDetail>(detailKey(id), { session, messages: [] });
    const list = { queryKey: queryKeys.assistant.list() };
    queryClient?.setQueryData<Conversation[]>(list.queryKey, (old) => old && [session, ...old.filter((c) => c.session_id !== id)]);
    // Still loading for the first time: it was asked for before this conversation existed and would arrive without it,
    // and a first load is not started again by itself.
    const firstLoad = !queryClient?.getQueryData(list.queryKey);
    void (firstLoad ? queryClient?.cancelQueries(list) : Promise.resolve())?.then(() => queryClient?.invalidateQueries(list));
    // What was typed meanwhile is the next question of this conversation.
    const typed = drafts.get(NEW);
    pendings.delete(NEW);
    drafts.delete(NEW);
    if (typed) drafts.set(id, typed);
    const added = takeTray(NEW);
    if (added.length > 0) trays.set(id, added);
    begin(id, content, [], files);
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
    begin(id, pending.content, messages.map((m) => m.message_id), pending.files);
  },

  /** The same file again. */
  retryFile(id: string) {
    const pending = pendings.get(id);
    if (pending?.phase !== 'fileProblem') return;
    change(id, pending.token, { phase: 'uploading', files: pending.files?.map((f) => ({ ...f, why: undefined, maybe: undefined })) });
    void prepare(id, pending.token);
  },
  sendWithoutFile(id: string) {
    const pending = pendings.get(id);
    if (pending?.phase !== 'fileProblem') return;
    const files = pending.files?.filter((f) => !f.why) ?? [];
    change(id, pending.token, { phase: files.some((f) => !f.id) ? 'uploading' : files.length > 0 ? 'preparing' : 'sending', sentAt: Date.now(), files });
    void prepare(id, pending.token);
  },
  /** "Check again" on files that take too long. */
  checkFiles(id: string) {
    const pending = pendings.get(id);
    if (pending?.phase !== 'stuck' || pending.rechecking) return;
    change(id, pending.token, { rechecking: true, recheckFailed: false });
    void prepare(id, pending.token);
  },
  /** Its files block the conversation, or it has no room for more: the question goes to a new one. */
  startOver(id: string) {
    const pending = pendings.get(id);
    if (pending?.phase !== 'stuck' && pending?.phase !== 'fileProblem') return;
    moveToNew(id, pending.content);
    emit();
  },

  /** "Edit": the question that did not arrive goes back to the composer, with its files. */
  edit(id: string) {
    const pending = pendings.get(id);
    if (pending?.phase !== 'notSent' && pending?.phase !== 'fileProblem') return;
    comeBack(id, pending);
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
    trays.delete(id);
    notes.delete(id);
    lost.delete(id);
    attached.delete(id);
    metered.delete(id);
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
