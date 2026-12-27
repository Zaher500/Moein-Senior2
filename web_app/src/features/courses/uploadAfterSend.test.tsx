import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { ApiError } from '../../shared/api/errors';
import type { UploadOptions } from '../../shared/api/client';
import { makeToken } from '../../test/fixtures';
import { makeCourse, seedCourses } from '../../test/msw/courses';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import './coursesChunk'; // loaded before the tests' clock starts (renderApp.tsx)

// MSW sends the whole body and the answer together, so "the file was sent, no answer yet" cannot
// be reached through it. Here the upload call is replaced and the test says when the body is sent.

const upload = vi.hoisted(() => ({ options: null as UploadOptions | null }));

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  uploadLecture: vi.fn((_courseId: string, _input: unknown, options: UploadOptions) => {
    upload.options = options;
    return new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new ApiError({ status: 0, code: 'aborted', message: 'aborted' })));
    });
  }),
}));

const t = i18n.t.bind(i18n);

beforeEach(() => {
  setPreferences({ lang: 'en' });
  upload.options = null;
});

async function startUpload() {
  const course = makeCourse({ course_name: 'Databases' });
  seedCourses([course]);
  const lectureListCalls = { count: 0 };
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'GET' && request.url.endsWith(`/api/courses/${course.course_id}/lectures/`)) lectureListCalls.count += 1;
  });
  const app = await renderApp(`/courses/${course.course_id}`, { token: makeToken() });
  const user = userEvent.setup();
  await user.click((await screen.findAllByRole('button', { name: t('lectures.upload.action') }))[0]);
  const dialog = screen.getByRole('dialog');
  await user.upload(within(dialog).getByLabelText(t('lectures.upload.file')), new File(['%PDF'], 'Trees.pdf', { type: 'application/pdf' }));
  await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.submit') }));
  await waitFor(() => expect(upload.options).not.toBeNull());
  act(() => {
    upload.options!.onProgress?.(4, 4);
    upload.options!.onBodySent?.();
  });
  expect(await within(dialog).findByText(t('lectures.upload.saving'))).toBeInTheDocument();
  return { ...app, user, dialog, lectureListCalls };
}

describe('upload: cancelled after the file was sent', () => {
  it('"Stop" closes, refreshes the list and says the server may still have saved it', async () => {
    const { user, dialog, lectureListCalls } = await startUpload();
    const before = lectureListCalls.count;
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.stop') }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(t('lectures.upload.cancelledAfterSend', { name: 'Trees' }))).toBeInTheDocument();
    await waitFor(() => expect(lectureListCalls.count).toBeGreaterThan(before));
  });

  it('leaving the page (after confirming) does the same', async () => {
    const { user, dialog, router } = await startUpload();
    await act(() => router.navigate('/'));
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.leave') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(screen.getByText(t('lectures.upload.cancelledAfterSend', { name: 'Trees' }))).toBeInTheDocument();
  });
});
