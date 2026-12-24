import { HttpResponse, http } from 'msw/http';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { server } from '../../test/msw/server';
import {
  deleteCourse,
  deleteLecture,
  exportSummary,
  fetchLectureFile,
  getCourseLectures,
  getLecture,
  getLectureSummary,
  renameLecture,
  uploadLecture,
} from './api';

// Each call hits the path and method the Course service / Summarizer define (Course/urls.py,
// summarizer/urls.py behind the gateway's /api/summarize prefix).

function record() {
  const seen: Array<{ method: string; path: string; body?: string }> = [];
  server.events.on('request:start', async ({ request }) => {
    const body = request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.clone().text();
    seen.push({ method: request.method, path: new URL(request.url).pathname, body });
  });
  return seen;
}

describe('courses api', () => {
  it('uses the backend paths and methods', async () => {
    server.use(
      http.all('*/api/*', ({ request }) =>
        new URL(request.url).pathname.includes('/summarize/')
          ? new HttpResponse(new Uint8Array([1]), { headers: { 'Content-Type': 'application/pdf' } })
          : HttpResponse.json({}),
      ),
    );
    const seen = record();

    await getCourseLectures('c1');
    await renameLecture('c1', 'l1', 'الأسبوع 2');
    await deleteLecture('c1', 'l1');
    await deleteCourse('c1');
    await getLecture('l1');
    await getLectureSummary('l1');
    await exportSummary('l1', 'pdf');
    await exportSummary('l1', 'word');
    await fetchLectureFile('/api/media/s1/c1/0b1c.pdf/');
    server.events.removeAllListeners();

    expect(seen).toEqual([
      { method: 'GET', path: '/api/courses/c1/lectures/' },
      { method: 'PUT', path: '/api/courses/c1/lectures/l1/update-name/', body: JSON.stringify({ lecture_name: 'الأسبوع 2' }) },
      { method: 'DELETE', path: '/api/courses/c1/lectures/l1/delete/' },
      { method: 'DELETE', path: '/api/courses/c1/delete/' },
      { method: 'GET', path: '/api/lectures/l1/' },
      { method: 'GET', path: '/api/lectures/l1/summary/' },
      { method: 'GET', path: '/api/summarize/summary/l1/pdf/' },
      { method: 'GET', path: '/api/summarize/summary/l1/word/' },
      { method: 'GET', path: '/api/media/s1/c1/0b1c.pdf/' },
    ]);
  });

  it('encodes ids, so a malformed one cannot change the path', async () => {
    server.use(http.get('*/api/lectures/*', () => HttpResponse.json({})));
    const seen = record();
    await getLecture('a/../b');
    server.events.removeAllListeners();
    expect(seen[0].path).toBe('/api/lectures/a%2F..%2Fb/');
  });

  it('uploads lecture_name and file as multipart', async () => {
    let body = '';
    server.use(
      http.post('*/api/courses/c1/lectures/upload/', async ({ request }) => {
        body = await request.text();
        return HttpResponse.json({ message: 'Lecture uploaded successfully', lecture: {}, file_saved_as: 'x.pdf' }, { status: 201 });
      }),
    );
    const file = new File(['%PDF'], 'محاضرة 1.pdf', { type: 'application/pdf' });
    await expect(uploadLecture('c1', { lectureName: 'Week 1', file })).resolves.toMatchObject({ file_saved_as: 'x.pdf' });
    expect(body).toContain('name="lecture_name"\r\n\r\nWeek 1');
    expect(body).toContain('name="file"; filename="');
  });

  it('keeps the 409 summary_status and maps the RAG 503 to "nothing was deleted"', async () => {
    server.use(
      http.get('*/api/lectures/l1/summary/', () =>
        HttpResponse.json({ error: 'Summary is not ready yet', summary_status: 'PROCESSING' }, { status: 409 }),
      ),
      http.delete('*/api/courses/c1/lectures/l1/delete/', () =>
        HttpResponse.json({ error: 'Could not remove lecture content from search. Try again.' }, { status: 503 }),
      ),
    );
    const summaryError = await getLectureSummary('l1').catch((e: unknown) => e);
    expect(summaryError).toBeInstanceOf(ApiError);
    expect((summaryError as ApiError).body).toMatchObject({ summary_status: 'PROCESSING' });

    const deleteError = await deleteLecture('c1', 'l1').catch((e: unknown) => e);
    expect(describeError(deleteError)).toEqual({ key: 'errors.deleteSearchUnavailable' });
  });
});
