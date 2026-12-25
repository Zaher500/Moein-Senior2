import { createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { formatTime } from '../../i18n/formatDate';
import { makeToken } from '../../test/fixtures';
import { pdf, png } from '../../test/files';
import { chatId, fileId, useAssistant as installAssistant, type AssistantDb } from '../../test/msw/assistant';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import type { Source } from './api';
import './AnswerText'; // loaded before the tests' clock starts (renderApp.tsx)
import './assistantChunk';
import { fileTiming } from './sendStore';
import { isolate } from './text';

const t = i18n.t.bind(i18n);
const realTiming = { ...fileTiming };
let db: AssistantDb;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  window.scrollTo = () => {}; // jsdom has none
  db = installAssistant();
  Object.assign(fileTiming, { pollMs: 10, slowAfterMs: 1e6, stuckAfterMs: 1e6 });
});
afterEach(() => Object.assign(fileTiming, realTiming));

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: t('assistant.composer.label') });
const sendButton = () => screen.getByRole('button', { name: t('assistant.composer.send') });
const picker = () => screen.getByTestId<HTMLInputElement>('file-picker');
const tray = () => screen.queryByRole('list', { name: t('assistant.files.label') });
const problem = (why: 'password' | 'unknown' | 'limit', name: string) => screen.findByText((_, node) => node?.tagName === 'SPAN' && !!node.textContent?.startsWith(t(`assistant.files.failed.${why}`, { name: isolate(name) })));

async function open(texts = ['Q', 'A']) {
  db.add('Chat', texts);
  const app = await renderApp(`/assistant/${chatId(1)}`, { token: makeToken() });
  await screen.findByRole('textbox', { name: t('assistant.composer.label') });
  await waitFor(() => expect(sendButton()).toBeInTheDocument());
  await screen.findByRole('list', { name: t('assistant.thread.label') });
  return { user: userEvent.setup({ applyAccept: false }), path: () => app.router.state.location.pathname };
}

describe('adding files', () => {
  it('with the button: shown beside the box, removable, and sent only with a question', async () => {
    const { user } = await open();
    await user.upload(picker(), [pdf('notes.pdf'), png('photo.png')]);
    expect(within((await screen.findByRole('list', { name: t('assistant.files.label') }))).getAllByRole('listitem')).toHaveLength(2);
    // The limit is said from the start and stays. The box asks for the question, and Send says it is missing.
    expect(screen.getByText(t('assistant.files.hint'))).toBeInTheDocument();
    expect(box()).toHaveAttribute('placeholder', t('assistant.composer.askFiles'));
    expect(sendButton()).toHaveAccessibleDescription(`${t('assistant.composer.needQuestion')} ${t('assistant.files.hint')}`);
    await user.click(screen.getByRole('button', { name: t('assistant.files.remove', { name: 'photo.png' }) }));
    expect(within(tray()!).getAllByRole('listitem')).toHaveLength(1);
    expect(box()).toHaveFocus();
    expect(box()).toHaveAttribute('placeholder', t('assistant.composer.askFile'));
    await user.type(box(), 'Explain');
    expect(screen.getByText(t('assistant.files.hint'))).toBeInTheDocument();
    expect(sendButton()).toHaveAccessibleDescription(t('assistant.files.hint'));
    expect(db.uploads).toEqual([]);
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Answer to Explain')).toBeInTheDocument();
    expect(db.uploads).toEqual(['notes.pdf']);
    // Now it belongs to the question in the thread.
    expect(within(tray()!).getByText('notes.pdf')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('assistant.files.remove', { name: 'notes.pdf' }) })).toBeNull();
  });

  it('a wrong type says so, and can be dismissed', async () => {
    const { user } = await open();
    await user.upload(picker(), new File(['words'], 'essay.docx'));
    expect(await screen.findByRole('alert')).toHaveTextContent(t('assistant.files.notAdded.type', { name: isolate('essay.docx') }));
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: t('common.close') }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(tray()).toBeNull();
  });

  it('pasting: a screenshot gets a name; text that comes with a picture stays text', async () => {
    await open();
    const paste = (types: string[], files: File[]) => {
      const event = createEvent.paste(box(), { clipboardData: { types, files } });
      fireEvent(box(), event);
      return event.defaultPrevented;
    };
    expect(paste(['text/plain', 'Files'], [png('image.png')])).toBe(false);
    expect(paste(['Files'], [png('image.png')])).toBe(true);
    expect(await screen.findByText(`${t('assistant.files.pasted')}.png`)).toBeInTheDocument();
    expect(within(tray()!).getAllByRole('listitem')).toHaveLength(1);
  });

  it('dropping anywhere on the page: a place shows, then the file is added', async () => {
    await open();
    const dataTransfer = { types: ['Files'], files: [pdf('dropped.pdf')] };
    fireEvent.dragOver(document.body, { dataTransfer });
    expect(await screen.findByText(t('assistant.files.drop'))).toBeInTheDocument();
    fireEvent.drop(document.body, { dataTransfer });
    expect(await screen.findByText('dropped.pdf')).toBeInTheDocument();
    expect(screen.queryByText(t('assistant.files.drop'))).toBeNull();
    // Dragged text is not a file.
    fireEvent.dragOver(document.body, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(screen.queryByText(t('assistant.files.drop'))).toBeNull();
  });
});

describe('a question with files', () => {
  it('shows the question, its files and one line for each step', async () => {
    const { user } = await open();
    let finish = () => {};
    let ready = false;
    db.onUpload = (id, name) => new Promise((resolve) => (finish = () => resolve(HttpResponse.json(db.attach(id, name), { status: 202 }))));
    db.onLook = (file) => void (ready && (file.status = 'ready'));
    db.onSend = () => new Promise(() => {});
    await user.upload(picker(), pdf('a.pdf'));
    await user.type(box(), 'Explain{Enter}');
    const thread = screen.getByRole('list', { name: t('assistant.thread.label') });
    expect(within(thread).getByText('Explain')).toBeInTheDocument();
    expect(within(thread).getByText('a.pdf')).toBeInTheDocument();
    const step = (text: string) => waitFor(() => expect(within(thread).getAllByRole('status').at(-1)).toHaveTextContent(text));
    await step(t('assistant.waiting.uploading'));
    await waitFor(() => expect(db.uploads).toHaveLength(1));
    finish();
    await step(t('assistant.waiting.preparing'));
    ready = true;
    await step(t('assistant.waiting.title'));
  });

  it('a failed file: which one and why, and "send without it"', async () => {
    const { user } = await open();
    db.onLook = (file) => void Object.assign(file, file.original_name === 'secret.pdf' ? { status: 'failed', processing_step: 'encrypted' } : { status: 'ready' });
    await user.upload(picker(), [pdf('fine.pdf'), pdf('secret.pdf')]);
    await user.type(box(), 'Both{Enter}');
    expect(await problem('password', 'secret.pdf')).toHaveTextContent(t('assistant.files.notSent'));
    expect(db.sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: t('assistant.files.without') }));
    expect(await screen.findByText('Answer to Both')).toBeInTheDocument();
  });

  it('"choose another file" puts the text back and opens the file window', async () => {
    const { user } = await open();
    db.onLook = (file) => void Object.assign(file, { status: 'failed', processing_step: 'encrypted' });
    await user.upload(picker(), pdf('secret.pdf'));
    await user.type(box(), 'Mine{Enter}');
    let opened = 0;
    picker().addEventListener('click', () => (opened += 1));
    await user.click(await screen.findByRole('button', { name: t('assistant.files.another') }));
    expect(opened).toBe(1);
    expect(box()).toHaveValue('Mine');
    expect(tray()).toBeNull();
  });

  it('a file that stays in preparation: longer than usual, then two ways on', async () => {
    const { user, path } = await open();
    db.onLook = () => {};
    fileTiming.slowAfterMs = 0;
    await user.upload(picker(), pdf('slow.pdf'));
    await user.type(box(), 'Wait{Enter}');
    expect(await screen.findByText(t('assistant.waiting.slowFile'))).toBeInTheDocument();
    fileTiming.stuckAfterMs = 0;
    expect(await screen.findByRole('button', { name: t('assistant.problem.checkAgain') })).toBeInTheDocument();
    await user.type(box(), 'x');
    expect(sendButton()).toHaveAccessibleDescription(expect.stringContaining(t('assistant.composer.waitForFile')));
    await user.clear(box());
    await user.click(screen.getByRole('button', { name: t('assistant.files.newConversation') }));
    expect(path()).toBe('/assistant');
    expect(box()).toHaveValue('Wait');
    expect(within(tray()!).getByText('slow.pdf')).toBeInTheDocument();
  });
});

const lecture = (ref: number, n: number, extra: Partial<Extract<Source, { type: 'course' }>> = {}): Source => ({
  type: 'course', ref, lecture_id: fileId(n), course_id: fileId(100), lecture_name: `Lecture ${n}`, course_name: 'Databases', ...extra,
});

describe('sources', () => {
  const answer = (text: string, sources: Source[]) => {
    const add = db.add.bind(db);
    db.add = (...args) => {
      const conversation = add(...args);
      Object.assign(conversation.messages.at(-1)!, { content: text, sources });
      return conversation;
    };
    return open();
  };
  const chips = () => screen.queryAllByRole('button', { name: /^Source \d/ });

  it('chips only for numbers with a source, never in code; the list has only the cited lectures', async () => {
    await answer('One [3], two [2, 1], none [7]. `a[1]`\n\n```\nb[2]\n```', [lecture(1, 1), lecture(2, 2), lecture(3, 1), lecture(4, 4), { type: 'attachment', attachment_id: 'a', original_name: 'mine.pdf' }]);
    await waitFor(() => expect(chips().map((c) => c.textContent)).toEqual(['3', '2', '1']));
    expect(screen.getByText(/none \[7\]/)).toBeInTheDocument();
    expect(screen.getByText('a[1]')).toBeInTheDocument();
    const list = screen.getByRole('heading', { name: t('assistant.sources.title') }).parentElement!;
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Lecture 1Databases13', 'Lecture 2Databases2']);
    expect(screen.getByText('mine.pdf')).toBeInTheDocument();
    expect(within(list).queryByText('mine.pdf')).toBeNull();
  });

  it('nothing cited: no lecture list; no sources: as before', async () => {
    await answer('Plain [1] answer', [lecture(2, 2)]);
    expect(await screen.findByText('Plain [1] answer')).toBeInTheDocument();
    expect(screen.queryByText(t('assistant.sources.title'))).toBeNull();
    expect(chips()).toEqual([]);
  });

  it('the chip opens a card with a link to the lecture, by its present name', async () => {
    db.lectures = [{ lecture_id: fileId(1), lecture_name: 'New name', course_id: fileId(100), course_name: 'Databases' }];
    const { user } = await answer('See [1].', [lecture(1, 1)]);
    await user.click(await screen.findByRole('button', { name: /^Source 1/ }));
    const card = document.querySelector<HTMLElement>('[popover]')!; // jsdom cannot show popovers
    expect(card).toHaveAttribute('aria-label', t('assistant.sources.card'));
    expect(await within(card).findByText('New name')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: t('assistant.sources.open'), hidden: true })).toHaveAttribute('href', `/courses/${fileId(100)}/lectures/${fileId(1)}`);
  });

  it('a deleted lecture says so, and has no link', async () => {
    const { user } = await answer('See [1].', [lecture(1, 1)]);
    await user.click(await screen.findByRole('button', { name: /^Source 1/ }));
    expect(await screen.findByText(t('assistant.sources.deleted'))).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: t('assistant.sources.open'), hidden: true })).toBeNull();
  });

  it('missing names are looked up, else it is "one of your lectures"', async () => {
    db.lectures = [{ lecture_id: fileId(1), lecture_name: 'Found', course_id: fileId(100), course_name: 'Databases' }];
    await answer('See [1] and [2].', [lecture(1, 1, { lecture_name: null, course_name: null }), lecture(2, 2, { lecture_name: null, course_name: null })]);
    expect(await screen.findByText('Found')).toBeInTheDocument();
    expect(screen.getByText(t('assistant.sources.unnamed'))).toBeInTheDocument();
  });

  it('"Copy" leaves the marks out, and code alone', async () => {
    const { user } = await answer('Fast [1], small [2][3]. `a[1]` Kept [9].', [lecture(1, 1), lecture(2, 2), lecture(3, 3)]);
    await user.click(await screen.findByRole('button', { name: t('assistant.answer.copyLabel') }));
    expect(await navigator.clipboard.readText()).toBe('Fast, small. `a[1]` Kept [9].');
  });
});

describe('the files an answer cites', () => {
  it('a label with the page, heard as a reference; as it was written in code, in a copy, and for another file', async () => {
    const add = db.add.bind(db);
    const text = 'Two kinds (My notes.pdf, page 1) [1]. Drawn (plan.png). `(My notes.pdf, page 2)` Not (other.pdf, page 3).';
    db.add = (...args) => {
      const conversation = add(...args);
      const files = ['My notes.pdf', 'plan.png'].map((original_name, i): Source => ({ type: 'attachment', attachment_id: fileId(i), original_name }));
      Object.assign(conversation.messages.at(-1)!, { content: text, sources: [...files, lecture(1, 1)] });
      return conversation;
    };
    const { user } = await open();
    const first = (await screen.findByText(`Reference: ${isolate('My notes')}, page 1`)).parentElement!;
    expect(first).toHaveTextContent('My notes · p. 1');
    expect(first.closest('button, a')).toBeNull();
    expect(first.querySelector('button, a, [tabindex]')).toBeNull();
    expect(screen.getByText(`Reference: ${isolate('plan')}`)).toBeInTheDocument();
    expect(document.querySelectorAll('.file-ref')).toHaveLength(2);
    expect(screen.getByText('(My notes.pdf, page 2)').tagName).toBe('CODE');
    expect(screen.getByText(/Not \(other\.pdf, page 3\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('assistant.answer.copyLabel') }));
    expect(await navigator.clipboard.readText()).toBe(text.replace(' [1]', ''));
  });
});

describe('the daily limit', () => {
  it.each([
    [90, 'left', '45%'],
    [30, 'low', '15%'],
    [1, 'low', '<1%'],
  ] as const)('%i of 200 left', async (remaining, key, percent) => {
    const resets_at = new Date(Date.now() + 3_600_000).toISOString();
    db.onSend = (id, text) => db.answer(id, text, 'Done', { quota: { limit: remaining === 1 ? 2000 : 200, used: 0, remaining, resets_at } });
    const { user } = await open();
    expect(screen.queryByTestId('quota')).toBeNull();
    await user.type(box(), 'Go{Enter}');
    expect(await screen.findByTestId('quota')).toHaveTextContent(t(`assistant.quota.${key}`, { percent: isolate(percent), time: formatTime(Date.parse(resets_at), 'en') }));
  });
});
