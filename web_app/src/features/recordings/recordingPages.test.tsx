import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { queryKeys } from '../../shared/api/queryClient';
import { makeToken } from '../../test/fixtures';
import { recordingHandlers } from '../../test/msw/recordings';
import { server } from '../../test/msw/server';
import { recordingId, SECRETS, type RecordingServer } from '../../test/recordingServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import './recordingsChunk';

const t = i18n.t.bind(i18n);
const LIST = 'GET /stt/jobs/';
const TEXTS = `GET /stt/stt-status/${recordingId(1)}/`;

beforeEach(() => setPreferences({ lang: 'en' }));
afterEach(() => vi.restoreAllMocks());

async function open(path: string, fill?: (service: RecordingServer) => void, before?: Parameters<typeof recordingHandlers>[0]) {
  const mock = recordingHandlers(before);
  fill?.(mock.service);
  server.use(mock.handler);
  const app = await renderApp(path, { token: makeToken() });
  if (path === '/transcription') await screen.findByLabelText(t('recordings.upload.file'));
  return { ...app, ...mock, user: userEvent.setup({ applyAccept: false }), refresh: () => act(() => app.queryClient.invalidateQueries({ queryKey: queryKeys.recordings.list() })) };
}
const page = `/transcription/${recordingId(1)}`;
const row = async (name: string) => within((await screen.findByRole('link', { name })).closest('li')!);
const input = () => screen.getByLabelText(t('recordings.upload.file'));
const submit = () => screen.getByRole('button', { name: t('recordings.upload.submit') });
const audio = (name = 'Week 1.mp3') => new File(['ID3…'], name, { type: 'audio/mpeg' });
const menu = (name: string) => t('common.optionsFor', { name });

describe('the list', () => {
  it('empty: the upload and one sentence', async () => {
    await open('/transcription');
    expect(await screen.findByText(t('recordings.empty'))).toBeInTheDocument();
    expect(input()).toBeInTheDocument();
    expect(screen.getByText('Arabic recordings only, up to 100 MB')).toBeInTheDocument();
  });

  it('newest first, each with its state; delete only where the service accepts it, "Upload it again" only after a failure', async () => {
    await open('/transcription', (service) => {
      service.add(1, { status: 'queued', minutesAgo: 1 });
      service.add(2, { status: 'processing', minutesAgo: 2 });
      service.add(3, { summary_status: 'processing', minutesAgo: 3 });
      service.add(4);
      service.add(5, { summary_status: 'failed' });
      service.add(6, { status: 'failed' });
    });
    await row('lecture-1');
    const rows = screen.getAllByRole('listitem').filter((item) => item.querySelector('[data-state]'));
    const seen = rows.map((item) => [item.querySelector('a')!.textContent, item.querySelector('[data-state]')!.textContent, !!within(item).queryByRole('button', { name: /^Options/ }), !!within(item).queryByRole('button', { name: /^Upload it again/ })]);
    expect(seen).toEqual([
      ['lecture-1', 'Waiting', false, false],
      ['lecture-2', 'Turning it into text', false, false],
      ['lecture-3', 'Writing the summary', false, false],
      ['lecture-4', 'Ready', true, false],
      ['lecture-5', 'Transcript ready, no summary', true, false],
      ['lecture-6', "Couldn't be transcribed", true, true],
    ]);
  });

  it('a state that changes is seen in its row, and after 30 minutes the row says it takes longer', async () => {
    const { service, refresh } = await open('/transcription', (service) => {
      service.add(1, { status: 'processing', minutesAgo: 31 });
    });
    const one = await row('lecture-1');
    expect(one.getByText(t('recordings.late'))).toBeInTheDocument();
    service.step(service.list[0], 'transcribed');
    await refresh();
    expect(await one.findByText(t('recordings.state.summarizing'))).toBeInTheDocument();
    service.step(service.list[0], 'summarized');
    await refresh();
    expect(await one.findByText(t('recordings.state.ready'))).toBeInTheDocument();
    expect(one.queryByText(t('recordings.late'))).toBeNull();
  });

  it('cannot be loaded: says so, and tries again', async () => {
    let down = true;
    const { user } = await open('/transcription', (service) => service.add(1), () => (down ? HttpResponse.json({}, { status: 503 }) : undefined));
    expect(await screen.findByText(t('recordings.loadError'))).toBeInTheDocument();
    down = false;
    await user.click(await screen.findByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('link', { name: 'lecture-1' })).toBeInTheDocument();
  });
});

describe('the upload', () => {
  it('sends the file and shows its row; an .opus file goes as .ogg', async () => {
    const { user, service } = await open('/transcription');
    await screen.findByText(t('recordings.empty'));
    await user.upload(input(), audio('Week 1.opus'));
    await user.click(submit());
    expect((await row('Week 1')).getByText('Waiting')).toBeInTheDocument();
    expect(service.uploads).toEqual(['Week 1.ogg']);
    await waitFor(() => expect(submit()).toBeEnabled());
    expect(screen.queryByText('Week 1.opus')).toBeNull();
  });

  it('a wrong type, an empty and a missing file are refused before anything is sent', async () => {
    const { user, calls } = await open('/transcription');
    await user.upload(input(), new File(['%PDF'], 'notes.pdf'));
    expect(screen.getByRole('alert')).toHaveTextContent(t('recordings.upload.wrongType'));
    await user.upload(input(), new File([], 'empty.mp3'));
    expect(screen.getByRole('alert')).toHaveTextContent(t('errors.lectureFileEmpty'));
    await user.upload(input(), audio());
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('lectures.upload.remove') }));
    await user.click(submit());
    expect(screen.getByRole('alert')).toHaveTextContent(t('errors.lectureFileMissing'));
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual([]);
  });

  it('the answer is lost, but the recording is in the list: goes on as normal', async () => {
    const mock = await open('/transcription', (service) => service.add(1, { original_file_name: 'Week 1.mp3' }), (call) => {
      if (!call.startsWith('POST')) return;
      mock.service.upload('Week 1.mp3');
      return HttpResponse.json({ error: 'Gateway error' }, { status: 500 });
    });
    await screen.findByRole('link', { name: 'Week 1' });
    await mock.user.upload(input(), audio());
    await mock.user.click(submit());
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Week 1' })).toHaveLength(2));
    await waitFor(() => expect(submit()).toBeEnabled());
    expect(screen.queryByText(t('recordings.upload.unknown'))).toBeNull();
    expect(mock.calls.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  });

  it('the answer is lost and it is not there: says so, never sends again by itself, and "Refresh the list" finds it later', async () => {
    // One with the same name was there before: that is not this one.
    const { user, service, calls } = await open('/transcription', (service) => service.add(1, { original_file_name: 'Week 1.mp3' }), (call) => (call.startsWith('POST') ? HttpResponse.json({ error: 'Gateway error' }, { status: 500 }) : undefined));
    await screen.findByRole('link', { name: 'Week 1' });
    await user.upload(input(), audio());
    await user.click(submit());
    expect(await screen.findByText(t('recordings.upload.unknown'))).toBeInTheDocument();
    const refresh = screen.getByRole('button', { name: t('recordings.upload.refresh') });
    await user.click(refresh);
    await waitFor(() => expect(refresh).toBeEnabled());
    expect(screen.getByText(t('recordings.upload.unknown'))).toBeInTheDocument();
    service.upload('Week 1.mp3');
    await user.click(refresh);
    await waitFor(() => expect(screen.queryByText(t('recordings.upload.unknown'))).toBeNull());
    expect(screen.getAllByRole('link', { name: 'Week 1' })).toHaveLength(2);
    expect(calls.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  });

  it('503 of the service: one message, and the failed recording is in the list', async () => {
    const { user } = await open('/transcription', (service) => (service.queueDown = true));
    await user.upload(input(), audio());
    await user.click(submit());
    expect(await screen.findByText(t('recordings.upload.notStarted'))).toBeInTheDocument();
    expect((await row('Week 1')).getByText(t('recordings.state.failed'))).toBeInTheDocument();
    expect(screen.queryByText(t('recordings.upload.unknown'))).toBeNull();
  });

  it('refused by the gateway for its content: says why, and asks for another file', async () => {
    const { user } = await open('/transcription', undefined, (call) => (call.startsWith('POST') ? HttpResponse.json({ error: 'x', reason: 'INVALID_FILE_TYPE' }, { status: 415 }) : undefined));
    await user.upload(input(), audio());
    await user.click(submit());
    expect(await screen.findByText(t('errors.fileContent'))).toBeInTheDocument();
    expect(screen.queryByText('Week 1.mp3')).toBeNull();
  });

  it('leaving meanwhile asks first; "Leave" stops it', async () => {
    const { user, router } = await open('/transcription', undefined, (call) => (call.startsWith('POST') ? new Promise(() => {}) : undefined));
    await user.upload(input(), audio());
    await user.click(submit());
    await act(() => router.navigate('/courses'));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.stay') }));
    expect(router.state.location.pathname).toBe('/transcription');
    await act(() => router.navigate('/courses'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('lectures.upload.leave') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses'));
  });
});

describe('one recording', () => {
  it('the transcript is there while the summary is written; the page notices the summary itself, with one more request', async () => {
    const { user, service, refresh, calls } = await open(page, (service) => service.add(1, { summary_status: 'queued', minutesAgo: 3 }));
    expect(await screen.findByText(/سنتحدث عن هندسة المتطلبات/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(screen.getByText(t('recordings.page.summaryWorking'))).toBeInTheDocument();
    service.list[0].summary_status = 'processing';
    await refresh();
    expect(calls.filter((call) => call === TEXTS)).toHaveLength(1);
    service.step(service.list[0], 'summarized');
    await refresh();
    expect(await screen.findByRole('heading', { name: 'أنواع المتطلبات' })).toBeInTheDocument();
    expect(calls.filter((call) => call === TEXTS)).toHaveLength(2);
  });

  it('not transcribed yet: only the light list is asked for; the text comes when it is ready', async () => {
    const { service, refresh, calls } = await open(page, (service) => service.add(1, { status: 'queued', minutesAgo: 0 }));
    expect(await screen.findByText(t('recordings.page.working'))).toBeInTheDocument();
    expect(calls).not.toContain(TEXTS);
    expect(screen.queryByRole('button', { name: menu('lecture-1') })).toBeNull();
    service.step(service.list[0], 'transcribed');
    await refresh();
    expect(await screen.findByText(/سنتحدث عن هندسة المتطلبات/)).toBeInTheDocument();
  });

  it("never shows the service's own errors, the raw text or a path", async () => {
    const { user } = await open(page, (service) => service.add(1, { summary_status: 'failed' }));
    await screen.findByText(/سنتحدث عن هندسة المتطلبات/);
    await user.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(screen.getByText(t('recordings.page.summaryFailed'))).toBeInTheDocument();
    for (const secret of Object.values(SECRETS)) expect(document.body.innerHTML).not.toContain(secret);
  });

  it('no speech: only that sentence', async () => {
    await open(page, (service) => service.add(1, { summary_status: 'failed', cleaned_transcript: ' ' }));
    expect(await screen.findByText('We found no speech in this recording.')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText(t('recordings.state.noSummary'))).toBeNull();
  });

  it('failed: the way to upload it again', async () => {
    const { user, router } = await open(page, (service) => service.add(1, { status: 'failed' }));
    await user.click(await screen.findByRole('link', { name: t('recordings.again') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/transcription'));
    await waitFor(() => expect(input()).toHaveFocus());
  });

  it('copies the transcript, then the summary, and says so', async () => {
    const { user, service } = await open(page, (service) => service.add(1));
    await user.click(await screen.findByRole('button', { name: t('recordings.page.copyTranscript') }));
    expect(await navigator.clipboard.readText()).toBe(service.list[0].cleaned_transcript);
    expect(screen.getByRole('button', { name: t('recordings.page.copied') })).toBeInTheDocument();
    await user.keyboard('{Tab}');
    await user.click(screen.getByRole('tab', { name: 'Summary' }));
    await user.click(await screen.findByRole('button', { name: t('recordings.page.copySummary') }));
    expect(await navigator.clipboard.readText()).toBe(service.list[0].summary);
  });

  it('the arrow keys move between the tabs', async () => {
    const { user } = await open(page, (service) => service.add(1));
    await user.click(await screen.findByRole('tab', { name: 'Transcript' }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Summary' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Summary' })).toHaveAttribute('aria-selected', 'true');
  });

  it.each([`/transcription/${recordingId(9)}`, '/transcription/nonsense'])('%s: not found, with the way back', async (path) => {
    await open(path, (service) => service.add(1));
    expect(await screen.findByRole('heading', { name: t('recordings.page.missingTitle') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('recordings.back') })).toHaveAttribute('href', '/transcription');
  });
});

describe('delete', () => {
  const remove = async (user: Awaited<ReturnType<typeof open>>['user']) => {
    await user.click(await screen.findByRole('button', { name: menu('lecture-1') }));
    await user.click(await screen.findByRole('menuitem', { name: t('common.delete') }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
  };

  it('from the list: hidden at once, Undo brings it back; the toast closed: it is deleted', async () => {
    const { user, service } = await open('/transcription', (service) => {
      service.add(1);
      service.add(2);
    });
    await remove(user);
    expect(screen.queryByRole('link', { name: 'lecture-1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('lectures.delete.undo') }));
    expect(screen.getByRole('link', { name: 'lecture-1' })).toBeInTheDocument();
    expect(service.list).toHaveLength(2);
    await remove(user);
    await user.click(screen.getByRole('button', { name: t('common.dismiss') }));
    expect(await screen.findByText(t('recordings.delete.done', { name: 'lecture-1' }))).toBeInTheDocument();
    expect(service.list.map((one) => one.job_id)).toEqual([recordingId(2)]);
  });

  it('409: the row comes back, with a short message, and the list is fresh', async () => {
    const { user, service, calls } = await open(page, (service) => service.add(1));
    await remove(user);
    // From its own page: back to the list.
    expect(await screen.findByText(t('recordings.empty'))).toBeInTheDocument();
    service.list[0].summary_status = 'processing';
    const before = calls.filter((call) => call === LIST).length;
    await user.click(screen.getByRole('button', { name: t('common.dismiss') }));
    expect(await screen.findByText(t('recordings.delete.inUse', { name: 'lecture-1' }))).toBeInTheDocument();
    expect(await (await row('lecture-1')).findByText(t('recordings.state.summarizing'))).toBeInTheDocument();
    expect(calls.filter((call) => call === LIST).length).toBeGreaterThan(before);
  });
});
