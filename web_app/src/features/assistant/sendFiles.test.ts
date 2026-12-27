import type { QueryClient } from '@tanstack/react-query';
import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signIn, signOut } from '../auth/session';
import { createQueryClient, queryKeys } from '../../shared/api/queryClient';
import { makeToken } from '../../test/fixtures';
import { pdf, png } from '../../test/files';
import { fileId, useAssistant as installAssistant, type AssistantDb } from '../../test/msw/assistant';
import * as api from './api';
import type { ConversationDetail } from './api';
import { fileSize, filesInHistory, inspect, withRightEnding } from './files';
import { fileTiming, NEW, sendStore } from './sendStore';
import { storageKey } from './storage';

/** MSW does not say when a file has left the device (the browser does; e2e/assistantFiles.spec.ts): said here. */
let fileLeaves = true;
function sayWhenSent() {
  const { uploadAttachment } = api;
  vi.spyOn(api, 'uploadAttachment').mockImplementation((id, file, options) => {
    if (fileLeaves) options.onBodySent?.();
    return uploadAttachment(id, file, options);
  });
}

const realTiming = { ...fileTiming };
let db: AssistantDb;
let queryClient: QueryClient;
let notify: ReturnType<typeof vi.fn<(id: string, outcome: 'answered' | 'problem') => void>>;

const until = (check: () => void) => vi.waitFor(check, { timeout: 3000, interval: 10 });
const connect = () => sendStore.connect({ queryClient, notify });
const messagesOf = (id: string) => queryClient.getQueryData<ConversationDetail>(queryKeys.assistant.detail(id))?.messages ?? [];
const phase = (id: string) => sendStore.pending(id)?.phase;
const names = (key: string) => sendStore.tray(key).map((f) => f.name);
const failure = (id: string) => sendStore.pending(id)?.files?.find((f) => f.why)?.why;
function openConversation(texts: string[] = ['Q', 'A']) {
  const conversation = db.add('Chat', texts);
  queryClient.setQueryData<ConversationDetail>(queryKeys.assistant.detail(conversation.session_id), { session: conversation, messages: [...conversation.messages] });
  sendStore.view(conversation.session_id);
  return conversation.session_id;
}
async function ask(id: string, text: string, ...files: File[]) {
  await sendStore.addFiles(id, files);
  sendStore.send(id, text, messagesOf(id));
}
const done = (id: string) => until(() => expect(sendStore.pending(id)).toBeUndefined());
const problem = (id: string) => until(() => expect(phase(id)).toBe('fileProblem'));
const reload = () => {
  sendStore.reset(); // memory is gone, the files with it; sessionStorage stays
  queryClient = createQueryClient();
  connect();
};
const forever = () => new Promise<Response>(() => {});
const fails = (name: string, step: string) => {
  db.onLook = (file) => void Object.assign(file, file.original_name === name ? { status: 'failed', processing_step: step } : { status: 'ready' });
};

beforeEach(() => {
  fileLeaves = true;
  sayWhenSent();
  db = installAssistant();
  queryClient = createQueryClient();
  notify = vi.fn();
  signIn(makeToken());
  connect();
  Object.assign(fileTiming, { pollMs: 10, slowAfterMs: 1e6, stuckAfterMs: 1e6 });
});
afterEach(() => {
  Object.assign(fileTiming, realTiming);
  vi.restoreAllMocks();
});

describe('real timing', () => {
  it('a look every 2 s, "taking longer" after 2 min, a way out after 15 min', () => {
    expect(realTiming).toEqual({ pollMs: 2_000, slowAfterMs: 120_000, stuckAfterMs: 900_000 });
  });
});

describe('checked by content before anything is sent', () => {
  it.each([
    ['a PDF', pdf('a.pdf'), { kind: 'pdf' }],
    ['a PDF with another ending', pdf('a.txt'), { kind: 'pdf' }],
    ['a PNG', png('a.png'), { kind: 'image' }],
    ['a JPEG', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'a.jpg'), { kind: 'image' }],
    ['text called .pdf', new File(['hello world'], 'a.pdf'), 'type'],
    ['nothing in it', new File([], 'a.pdf'), 'empty'],
  ])('%s', async (_, file, expected) => {
    expect(await inspect(file)).toEqual(expected);
  });

  it('15 MB is the most', async () => {
    const sized = (size: number) => Object.defineProperty(pdf('a.pdf'), 'size', { value: size });
    expect(await inspect(sized(15 * 1024 * 1024))).toEqual({ kind: 'pdf', thumb: undefined });
    expect(await inspect(sized(15 * 1024 * 1024 + 1))).toBe('size');
  });

  it('what cannot be read (a folder) says so', async () => {
    const folder = Object.defineProperty(pdf('folder'), 'slice', { value: () => ({ arrayBuffer: () => Promise.reject(new Error('x')) }) });
    expect(await inspect(folder)).toBe('unreadable');
  });

  it('sizes', () => {
    expect([1, 2048, 1024 * 1024, 2.44 * 1024 * 1024].map(fileSize)).toEqual(['1 KB', '2 KB', '1 MB', '2.4 MB']);
  });
});

describe('files wait for Send', () => {
  it('adding uploads nothing; each one can be removed', async () => {
    const id = openConversation();
    await sendStore.addFiles(id, [pdf('a.pdf'), png('b.png')]);
    expect(names(id)).toEqual(['a.pdf', 'b.png']);
    sendStore.removeFile(id, sendStore.tray(id)[0].key);
    expect(names(id)).toEqual(['b.png']);
    expect(db.uploads).toEqual([]);
  });

  it('says why a file was not added, until the next change', async () => {
    const id = openConversation();
    await sendStore.addFiles(id, [pdf('1.pdf'), new File(['x'], 'x.docx'), pdf('2.pdf'), pdf('3.pdf'), pdf('4.pdf')]);
    expect(names(id)).toEqual(['1.pdf', '2.pdf', '3.pdf']);
    expect(sendStore.notes(id)).toEqual([{ name: 'x.docx', why: 'type' }, { name: '4.pdf', why: 'count' }]);
    sendStore.removeFile(id, sendStore.tray(id)[0].key);
    expect(sendStore.notes(id)).toEqual([]);
  });

  it('the same file twice is added once', async () => {
    const id = openConversation();
    const file = pdf('a.pdf');
    await sendStore.addFiles(id, [file]);
    await sendStore.addFiles(id, [file]);
    expect(names(id)).toEqual(['a.pdf']);
  });

  it('files already in the conversation take their places, also ones only its history shows', async () => {
    const id = openConversation();
    const sources = [1, 2].map((n) => ({ type: 'attachment' as const, attachment_id: fileId(90 + n), original_name: `${n}.pdf` }));
    db.onSend = (chat, text) => db.answer(chat, text, 'A', {}, sources);
    sendStore.send(id, 'Q2', messagesOf(id));
    await done(id);
    await sendStore.addFiles(id, [pdf('3.pdf'), pdf('4.pdf')]);
    expect(names(id)).toEqual(['3.pdf']);
    expect(sendStore.notes(id)).toEqual([{ name: '4.pdf', why: 'count' }]);
  });

  it('files older than 30 days are gone from a conversation, so they take no place', () => {
    const message = { message_id: '1', role: 'assistant' as const, content: '', created_at: '2026-01-01T00:00:00Z', sources: [{ type: 'attachment' as const, attachment_id: 'x', original_name: 'x' }] };
    const day = 24 * 3_600_000;
    expect(filesInHistory([message], Date.parse(message.created_at) + 29 * day)).toEqual(['x']);
    expect(filesInHistory([message], Date.parse(message.created_at) + 31 * day)).toEqual([]);
  });
});

describe('Send with files', () => {
  it('uploads one after another, waits until all are ready, then asks', async () => {
    const id = openConversation();
    let looks = 0;
    db.onLook = (file) => void (looks++ > 3 && (file.status = 'ready'));
    await ask(id, 'About these', pdf('a.pdf'), png('b.png'));
    expect(phase(id)).toBe('uploading');
    expect(sendStore.tray(id)).toEqual([]);
    await until(() => expect(phase(id)).toBe('preparing'));
    expect(db.uploads).toEqual(['a.pdf', 'b.png']);
    expect(db.sent).toEqual([]);
    await done(id);
    expect(db.sent).toEqual(['About these']);
    // The question keeps its files (the backend does not say which question they came with).
    expect(sendStore.filesOf(messagesOf(id).at(-2)!.message_id)?.map((f) => f.name)).toEqual(['a.pdf', 'b.png']);
  });

  it('the first question of a new conversation takes its files along', async () => {
    sendStore.view(NEW);
    await sendStore.addFiles(NEW, [pdf('a.pdf')]);
    const opened = vi.fn();
    await sendStore.sendFirst('First', opened);
    const id = db.conversations[0].session_id;
    expect(opened).toHaveBeenCalledWith(id);
    await done(id);
    expect(db.uploads).toEqual(['a.pdf']);
    expect(db.sent).toEqual(['First']);
  });

  it('the conversation could not be created: text and files come back', async () => {
    const { server } = await import('../../test/msw/server');
    const { http } = await import('msw/http');
    server.use(http.post('*/api/chat/sessions/create/', () => HttpResponse.json({ error: 'x' }, { status: 500 })));
    await sendStore.addFiles(NEW, [pdf('a.pdf')]);
    await sendStore.sendFirst('First', () => {});
    expect(sendStore.draft(NEW)).toBe('First');
    expect(names(NEW)).toEqual(['a.pdf']);
    expect(db.uploads).toEqual([]);
  });

  it.each([
    ['page_limit', 'pages'],
    ['encrypted', 'password'],
    ['corrupted', 'damaged'],
    ['provider_rejected', 'unreadable'],
  ])('two files, one fails (%s): not asked, and it says which', async (step, why) => {
    const id = openConversation();
    fails('bad.pdf', step);
    await ask(id, 'Both', pdf('good.pdf'), pdf('bad.pdf'));
    await problem(id);
    expect(sendStore.pending(id)?.files?.map((f) => [f.name, f.why])).toEqual([['good.pdf', undefined], ['bad.pdf', why]]);
    expect(db.sent).toEqual([]);
    sendStore.sendWithoutFile(id);
    await done(id);
    expect(db.sent).toEqual(['Both']);
    expect(db.uploads).toEqual(['good.pdf', 'bad.pdf']);
  });

  it('another file instead: the text is back, the good file stays, the failed one takes no place', async () => {
    const id = openConversation();
    fails('bad.pdf', 'corrupted');
    await ask(id, 'Three', pdf('1.pdf'), pdf('2.pdf'), pdf('bad.pdf'));
    await problem(id);
    sendStore.edit(id);
    expect(sendStore.draft(id)).toBe('Three');
    expect(sendStore.tray(id).map((f) => [f.name, !!f.id])).toEqual([['1.pdf', true], ['2.pdf', true]]);
    await ask(id, 'Three', pdf('new.pdf'));
    await done(id);
    expect(db.uploads).toEqual(['1.pdf', '2.pdf', 'bad.pdf', 'new.pdf']);
    expect(db.sent).toEqual(['Three']);
  });

  it('too many uploads this hour: everything comes back, with the time', async () => {
    const id = openConversation();
    db.onUpload = () => HttpResponse.json({ error: 'x', code: 'rate_limited', retry_after_seconds: 1800 }, { status: 429 });
    await ask(id, 'Later', pdf('a.pdf'));
    await done(id);
    expect(sendStore.draft(id)).toBe('Later');
    expect(names(id)).toEqual(['a.pdf']);
    const refusal = sendStore.refusal(id);
    expect(refusal?.why).toBe('uploads');
    expect(Math.round((refusal!.until! - Date.now()) / 60_000)).toBe(30);
    // Without the file the question can go at once.
    sendStore.removeFile(id, sendStore.tray(id)[0].key);
    expect(sendStore.refusal(id)).toBeUndefined();
    sendStore.send(id, 'Later', messagesOf(id));
    await done(id);
    expect(db.sent).toEqual(['Later']);
  });

  it('the conversation has no room (a file added in another tab)', async () => {
    const id = openConversation();
    db.onUpload = () => HttpResponse.json({ error: 'x' }, { status: 409 });
    await ask(id, 'Full', pdf('a.pdf'));
    await problem(id);
    expect(failure(id)).toBe('limit');
    sendStore.startOver(id);
    expect(sendStore.draft(NEW)).toBe('Full');
    expect(names(NEW)).toEqual(['a.pdf']);
    expect(sendStore.pending(id)).toBeUndefined();
  });

  it('the conversation was deleted meanwhile: the question and its files move to a new one', async () => {
    const id = openConversation();
    db.onUpload = () => HttpResponse.json({ detail: 'No ChatSession matches the given query.' }, { status: 404 });
    await ask(id, 'Moved', pdf('a.pdf'));
    await done(id);
    expect(sendStore.draft(NEW)).toBe('Moved');
    expect(names(NEW)).toEqual(['a.pdf']);
    expect(sendStore.refusal(NEW)?.why).toBe('gone');
  });
});

describe('a lost connection', () => {
  it('before the file has left: nothing arrived, and it can be uploaded again', async () => {
    const id = openConversation();
    fileLeaves = false;
    db.onUpload = () => HttpResponse.error();
    await ask(id, 'Early', pdf('a.pdf'));
    await problem(id);
    expect(failure(id)).toBe('notUploaded');
    sendStore.edit(id);
    expect(names(id)).toEqual(['a.pdf']);
  });

  it('after the file has left: says it may be there, and uploads again only when the student asks', async () => {
    const id = openConversation();
    db.onUpload = () => HttpResponse.error();
    await ask(id, 'Lost', pdf('a.pdf'));
    await problem(id);
    expect(failure(id)).toBe('unknown');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(db.uploads).toEqual(['a.pdf']);
    db.onUpload = (chat, name) => HttpResponse.json(db.attach(chat, name), { status: 202 });
    sendStore.retryFile(id);
    await done(id);
    expect(db.uploads).toEqual(['a.pdf', 'a.pdf']);
  });

  it('it did arrive: the question waits for it, and asks by itself when it is ready', async () => {
    const id = openConversation();
    db.onUpload = (chat, name) => (db.attach(chat, name), HttpResponse.error());
    let ready = false;
    db.onLook = (file) => void (ready && (file.status = 'ready'));
    await ask(id, 'Without', pdf('a.pdf'));
    await problem(id);
    sendStore.sendWithoutFile(id);
    await until(() => expect(sendStore.pending(id)?.files).toMatchObject([{ other: true, ready: false }]));
    expect(phase(id)).toBe('preparing');
    expect(db.sent).toHaveLength(1); // refused with 409: nothing was saved
    ready = true;
    await done(id);
    expect(messagesOf(id).filter((m) => m.content === 'Without')).toHaveLength(1);
    expect(db.uploads).toEqual(['a.pdf']);
  });

  it('while it is being prepared: says so and goes on by itself', async () => {
    const id = openConversation();
    db.onLook = () => HttpResponse.error();
    await ask(id, 'Go on', pdf('a.pdf'));
    await until(() => expect(sendStore.pending(id)?.offline).toBe(true));
    db.onLook = (file) => void (file.status = 'ready');
    await done(id);
    expect(db.sent).toEqual(['Go on']);
  });
});

describe('a file that stays in preparation', () => {
  async function stuck() {
    const id = openConversation();
    db.onLook = () => {};
    fileTiming.stuckAfterMs = 40;
    await ask(id, 'Stuck', pdf('a.pdf'));
    await until(() => expect(phase(id)).toBe('stuck'));
    return id;
  }

  it('"Check again" goes on when it is ready', async () => {
    const id = await stuck();
    sendStore.checkFiles(id);
    await until(() => expect(sendStore.pending(id)).toMatchObject({ phase: 'stuck', rechecking: false }));
    db.onLook = (file) => void (file.status = 'ready');
    sendStore.checkFiles(id);
    await done(id);
    expect(db.sent).toEqual(['Stuck']);
  });

  it('a new conversation takes the text and the file along; the old one can be used again', async () => {
    const id = await stuck();
    sendStore.startOver(id);
    expect(sendStore.draft(NEW)).toBe('Stuck');
    expect(sendStore.tray(NEW)).toMatchObject([{ name: 'a.pdf' }]);
    expect(sendStore.tray(NEW)[0].id).toBeUndefined();
    expect(sendStore.pending(id)).toBeUndefined();
  });
});

describe("the gateway's check of a file", () => {
  const refuse = (status: number, reason: string) => () => Promise.resolve(HttpResponse.json({ error: 'The server says', reason }, { status }));
  it.each([
    [400, 'FILE_REQUIRED', 'broken'],
    [400, 'EMPTY_FILE', 'empty'],
    [413, 'FILE_TOO_LARGE', 'size'],
    [415, 'INVALID_FILE_TYPE', 'content'],
    [422, 'SUSPICIOUS_FILE', 'unsafe'],
    [422, 'SOMETHING_NEW', 'refused'],
  ])('refused (%i %s): it does not come back with the question', async (status, reason, why) => {
    const id = openConversation();
    db.onUpload = refuse(status, reason);
    await ask(id, 'Mine', pdf('a.pdf'));
    await problem(id);
    expect(failure(id)).toBe(why);
    sendStore.edit(id);
    expect(sendStore.draft(id)).toBe('Mine');
    expect(names(id)).toEqual([]);
  });

  it.each([
    [504, 'ANTIVIRUS_TIMEOUT', 'scanSlow'],
    [503, 'ANTIVIRUS_UNAVAILABLE', 'scanOff'],
    [503, 'SOMETHING_NEW', 'notTaken'],
  ])('not checked (%i %s): it never arrived, and the same file can be sent again', async (status, reason, why) => {
    const id = openConversation();
    const { onUpload } = db;
    db.onUpload = refuse(status, reason);
    await ask(id, 'Mine', pdf('a.pdf'));
    await problem(id);
    expect(failure(id)).toBe(why);
    expect(sendStore.pending(id)?.files?.[0].maybe).toBeUndefined();
    db.onUpload = onUpload;
    sendStore.retryFile(id);
    await done(id);
    expect(db.uploads).toEqual(['a.pdf', 'a.pdf']);
    expect(db.sent).toEqual(['Mine']);
  });
});

describe('another conversation meanwhile', () => {
  it('the upload goes on, each has its own files, and a toast tells how it ended', async () => {
    const first = openConversation();
    let finish = () => {};
    db.onUpload = (id, name) => new Promise((resolve) => (finish = () => resolve(HttpResponse.json(db.attach(id, name), { status: 202 }))));
    await ask(first, 'One', pdf('one.pdf'));
    await until(() => expect(db.uploads).toEqual(['one.pdf']));
    const second = openConversation();
    await sendStore.addFiles(second, [pdf('two.pdf')]);
    expect(phase(first)).toBe('uploading');
    finish();
    await until(() => expect(notify).toHaveBeenCalledWith(first, 'answered'));
    expect(names(second)).toEqual(['two.pdf']);
    expect(db.sent).toEqual(['One']);
  });
});

describe('after a reload', () => {
  it('files not uploaded yet: the text is back, and they must be chosen again', async () => {
    const id = openConversation();
    await sendStore.addFiles(id, [pdf('a.pdf')]);
    sendStore.setDraft(id, 'Typed');
    reload();
    expect(sendStore.draft(id)).toBe('Typed');
    expect(sendStore.tray(id)).toEqual([]);
    expect(sendStore.lost(id)).toEqual({ names: ['a.pdf'], maybe: false });
    await sendStore.addFiles(id, [pdf('a.pdf')]);
    expect(sendStore.lost(id)).toBeUndefined();
  });

  it('during an upload: the question comes back, and it says the file may be there', async () => {
    const id = openConversation();
    db.onUpload = forever;
    await ask(id, 'During', pdf('a.pdf'));
    await until(() => expect(sendStore.pending(id)?.files?.[0].maybe).toBe(true));
    reload();
    expect(sendStore.pending(id)).toBeUndefined();
    expect(sendStore.draft(id)).toBe('During');
    expect(sendStore.lost(id)).toEqual({ names: ['a.pdf'], maybe: true });
  });

  it('after the upload: goes on from the remembered id, without uploading again', async () => {
    const id = openConversation();
    db.onLook = () => {};
    await ask(id, 'After', pdf('a.pdf'));
    await until(() => expect(phase(id)).toBe('preparing'));
    reload();
    expect(phase(id)).toBe('preparing');
    db.onLook = (file) => void (file.status = 'ready');
    await done(id);
    expect(db.uploads).toEqual(['a.pdf']);
    expect(db.sent).toEqual(['After']);
  });

  it('while a new conversation was being created: a draft again, with its files to choose', async () => {
    await sendStore.addFiles(NEW, [pdf('a.pdf')]);
    void sendStore.sendFirst('New', () => {});
    reload();
    expect(sendStore.draft(NEW)).toBe('New');
    expect(sendStore.lost(NEW)?.names).toEqual(['a.pdf']);
  });
});

describe('logout', () => {
  it('stops the upload and forgets files, ids, texts and the limit', async () => {
    const id = openConversation();
    db.onUpload = forever;
    await ask(id, 'Private', pdf('a.pdf'));
    await sendStore.addFiles(NEW, [pdf('b.pdf')]);
    await until(() => expect(db.uploads).toEqual(['a.pdf']));
    signOut();
    expect(sessionStorage.getItem(storageKey('user-1'))).toBeNull();
    expect(sendStore.pending(id)).toBeUndefined();
    expect(sendStore.tray(NEW)).toEqual([]);
    expect(sendStore.lost(id)).toBeUndefined();
    signIn(makeToken());
    expect(sendStore.draft(id)).toBe('');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(db.sent).toEqual([]);
  });
});

describe('the daily limit', () => {
  const answerWith = (quota: object | null) => (db.onSend = (id, text) => db.answer(id, text, 'A', { quota }));
  const tomorrow = () => new Date(Date.now() + 3_600_000).toISOString();

  it('is known only where the backend returned it', async () => {
    const id = openConversation();
    const other = openConversation();
    sendStore.send(other, 'Q', messagesOf(other));
    await done(other);
    expect(sendStore.quota(other)).toBeNull();
    answerWith({ limit: 200, used: 170, remaining: 30, resets_at: tomorrow() });
    sendStore.send(id, 'Q', messagesOf(id));
    await done(id);
    expect(sendStore.quota(id)?.left).toBeCloseTo(0.15);
    expect(sendStore.quota(other)).toBeNull();
    reload();
    expect(sendStore.quota(id)?.left).toBeCloseTo(0.15);
  });

  it.each([
    ['no limit is set', { limit: null, used: 5, remaining: null, resets_at: tomorrow() }],
    ['the backend could not read it', null],
    ['its time is over', { limit: 200, used: 170, remaining: 30, resets_at: new Date(Date.now() - 1000).toISOString() }],
  ])('nothing when %s', async (_, quota) => {
    const id = openConversation();
    answerWith(quota);
    sendStore.send(id, 'Q', messagesOf(id));
    await done(id);
    expect(sendStore.quota(id)).toBeNull();
  });
});

describe('the ending of a file', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]);
  it.each([
    [PNG, 'board.jpg', 'board.png'],
    [PNG, 'a.b.JPEG', 'a.b.png'],
    [PNG, 'لوح الدرس', 'لوح الدرس.png'],
    [PNG, 'Notes 12.5', 'Notes 12.5.png'],
    [PNG, 'board.', 'board.png'],
    [PNG, '.jpg', 'image.png'],
    [JPEG, 'photo.jfif', 'photo.jpg'],
    [JPEG, 'photo.PNG', 'photo.jpg'],
    [JPEG, 'photo.webp', 'photo.jpg'],
    [PNG, 'scan.pdf', 'scan.png'],
    ['%PDF-1.7', 'notes.txt', 'notes.pdf'],
    ['%PDF-1.7', 'notes.docx', 'notes.pdf'],
    ['%PDF-1.7', 'scan.JPG', 'scan.pdf'],
    ['%PDF-1.7', 'المحاضرة 3.1', 'المحاضرة 3.1.pdf'],
    ['%PDF-1.7', 'notes.', 'notes.pdf'],
    ['%PDF-1.7', '.pdf', 'document.pdf'],
  ])('is corrected, the rest of the name stays (%#: %s, %s)', async (bytes, name, right) => {
    const fixed = await withRightEnding(new File([bytes], name, { lastModified: 7 }));
    expect([fixed.name, fixed.type, fixed.size, fixed.lastModified]).toEqual([right, right.endsWith('pdf') ? 'application/pdf' : right.endsWith('png') ? 'image/png' : 'image/jpeg', bytes.length, 7]);
  });

  it.each([
    [PNG, 'board.PNG'],
    [JPEG, 'photo.jpeg'],
    ['%PDF-1.7', 'notes.PDF'],
    ['text', 'notes.pdf'],
    ['GIF89a', 'photo.jpg'],
  ])('everything else stays as it is (%#: %s, %s)', async (bytes, name) => {
    const file = new File([bytes], name);
    expect(await withRightEnding(file)).toBe(file);
  });
});
