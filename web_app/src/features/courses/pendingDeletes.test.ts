import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signIn, signOut } from '../auth/session';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { countHidden, deleteKey, pendingDeletes, type DeleteCallbacks, type PendingDelete } from './pendingDeletes';

const item = (n: number, courseId = 'c1'): PendingDelete => ({ courseId, lectureId: `l${n}`, name: `Lecture ${n}` });
const courseItem = (courseId: string): PendingDelete => ({ courseId, name: `Course ${courseId}` });
const hiddenIds = () => [...pendingDeletes.getSnapshot().keys()];

/** Records DELETEs; `answer` picks the response per lecture. */
function deleteEndpoint(answer: (lectureId: string) => Response | Promise<Response> = () => HttpResponse.json({ message: 'ok' })) {
  const log: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  server.use(
    http.delete('*/api/courses/:courseId/lectures/:lectureId/delete/', async ({ params }) => {
      const id = String(params.lectureId);
      log.push(id);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await delay(10);
      inFlight -= 1;
      return answer(id);
    }),
    // A whole course: logged as "course:<id>".
    http.delete('*/api/courses/:courseId/delete/', async ({ params }) => {
      const id = `course:${String(params.courseId)}`;
      log.push(id);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await delay(10);
      inFlight -= 1;
      return answer(id);
    }),
  );
  return { log, maxInFlight: () => maxInFlight };
}

function callbacks() {
  const done: string[] = [];
  const failed: Array<{ id: string; status: unknown }> = [];
  const cb: DeleteCallbacks = {
    onDone: (i) => {
      // Still hidden here, so updating the caches cannot make it flash back.
      expect(hiddenIds()).toContain(deleteKey(i));
      done.push(deleteKey(i));
    },
    onFailed: (i, error) => failed.push({ id: deleteKey(i), status: (error as { status?: number }).status }),
  };
  return { cb, done, failed };
}

beforeEach(() => signIn(makeToken()));

describe('pending lecture deletes', () => {
  it('hides at once; undo in the window shows it again and sends nothing', async () => {
    const api = deleteEndpoint();
    pendingDeletes.hide(item(1));
    expect(hiddenIds()).toEqual(['l1']);
    pendingDeletes.undo('l1');
    expect(hiddenIds()).toEqual([]);
    await delay(30);
    expect(api.log).toEqual([]);
  });

  it('sends the DELETE when the window ends; 200 → done; undo after that is ignored', async () => {
    const api = deleteEndpoint();
    const { cb, done } = callbacks();
    pendingDeletes.hide(item(1));
    pendingDeletes.send('l1', cb);
    pendingDeletes.undo('l1'); // too late: the toast is closed
    await vi.waitFor(() => expect(done).toEqual(['l1']));
    expect(api.log).toEqual(['l1']);
    expect(hiddenIds()).toEqual([]);
  });

  it('sends several deletes one at a time, in order', async () => {
    const api = deleteEndpoint();
    const { cb, done } = callbacks();
    for (const n of [1, 2, 3]) pendingDeletes.hide(item(n));
    pendingDeletes.send('l2', cb);
    pendingDeletes.send('l1', cb);
    pendingDeletes.send('l3', cb);
    await vi.waitFor(() => expect(done).toHaveLength(3));
    expect(api.log).toEqual(['l2', 'l1', 'l3']); // the order their windows ended
    expect(api.maxInFlight()).toBe(1);
  });

  it('404 (already gone) counts as done; 503 brings the lecture back through onFailed', async () => {
    deleteEndpoint((id) =>
      id === 'l1'
        ? HttpResponse.json({ error: 'Lecture not found or access denied' }, { status: 404 })
        : HttpResponse.json({ error: 'Could not remove lecture content from search. Try again.' }, { status: 503 }),
    );
    const { cb, done, failed } = callbacks();
    pendingDeletes.hide(item(1));
    pendingDeletes.hide(item(2));
    pendingDeletes.send('l1', cb);
    pendingDeletes.send('l2', cb);
    await vi.waitFor(() => expect(failed).toHaveLength(1));
    expect(done).toEqual(['l1']);
    expect(failed).toEqual([{ id: 'l2', status: 503 }]);
    expect(hiddenIds()).toEqual([]);
  });

  it('a network error also brings it back', async () => {
    deleteEndpoint(() => HttpResponse.error());
    const { cb, failed } = callbacks();
    pendingDeletes.hide(item(1));
    pendingDeletes.send('l1', cb);
    await vi.waitFor(() => expect(failed).toEqual([{ id: 'l1', status: 0 }]));
    expect(hiddenIds()).toEqual([]);
  });

  it('a course is hidden and undone like a lecture; its DELETE goes when its window ends', async () => {
    const api = deleteEndpoint();
    const { cb, done } = callbacks();
    pendingDeletes.hide(courseItem('c1'));
    expect(hiddenIds()).toEqual(['c1']);
    expect(pendingDeletes.isUndoable('c1')).toBe(true);
    pendingDeletes.undo('c1');
    expect(hiddenIds()).toEqual([]);
    await delay(30);
    expect(api.log).toEqual([]);

    pendingDeletes.hide(courseItem('c1'));
    pendingDeletes.send('c1', cb);
    await vi.waitFor(() => expect(done).toEqual(['c1']));
    expect(api.log).toEqual(['course:c1']);
    expect(hiddenIds()).toEqual([]);
  });

  it("a course's own lecture deletes keep their undo while it waits, and are dropped when its DELETE is sent", async () => {
    const api = deleteEndpoint();
    const { cb, done } = callbacks();
    const closeToast = vi.fn();
    pendingDeletes.hide(item(1, 'c1'), closeToast);
    pendingDeletes.hide(item(2, 'c2'));
    pendingDeletes.hide(courseItem('c1'));
    // Waiting: the lecture's delete is untouched (undoing the course leaves it as it was).
    expect(pendingDeletes.isUndoable('l1')).toBe(true);
    expect(countHidden(pendingDeletes.getSnapshot(), 'c1')).toBe(1); // the course itself is not a lecture
    pendingDeletes.send('c1', cb);
    expect(hiddenIds()).toEqual(['l2', 'c1']);
    expect(closeToast).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(done).toEqual(['c1']));
    expect(api.log).toEqual(['course:c1']); // no DELETE for l1: it went with the course
  });

  it('a lecture DELETE already in flight finishes before its course is deleted', async () => {
    const api = deleteEndpoint();
    const { cb, done } = callbacks();
    pendingDeletes.hide(item(1, 'c1'));
    pendingDeletes.send('l1', cb);
    pendingDeletes.hide(courseItem('c1'));
    pendingDeletes.send('c1', cb);
    await vi.waitFor(() => expect(done).toEqual(['l1', 'c1']));
    expect(api.log).toEqual(['l1', 'course:c1']);
  });

  it('a failed course DELETE brings the course back (503: the backend deleted nothing)', async () => {
    deleteEndpoint(() => HttpResponse.json({ error: 'Could not remove lecture content from search. Try again.' }, { status: 503 }));
    const { cb, failed } = callbacks();
    pendingDeletes.hide(courseItem('c1'));
    pendingDeletes.send('c1', cb);
    await vi.waitFor(() => expect(failed).toEqual([{ id: 'c1', status: 503 }]));
    expect(hiddenIds()).toEqual([]);
  });

  it('ending the session cancels everything; a DELETE already in flight is ignored', async () => {
    const api = deleteEndpoint();
    const { cb, done, failed } = callbacks();
    const closeToast = vi.fn();
    pendingDeletes.hide(item(1));
    pendingDeletes.send('l1', cb); // in flight
    pendingDeletes.hide(item(2));
    pendingDeletes.send('l2', cb); // queued behind it
    pendingDeletes.hide(item(3), closeToast); // still in its window
    signOut();
    expect(hiddenIds()).toEqual([]);
    expect(closeToast).toHaveBeenCalledTimes(1);
    await delay(50);
    expect(api.log).toEqual(['l1']);
    expect(done).toEqual([]);
    expect(failed).toEqual([]);
  });

  it('hiding the same lecture twice keeps one entry', () => {
    pendingDeletes.hide(item(1));
    pendingDeletes.hide(item(1));
    expect(hiddenIds()).toEqual(['l1']);
  });

  it('undo is possible only while waiting; undoing from elsewhere closes the toast', () => {
    deleteEndpoint(async () => {
      await delay('infinite');
      return HttpResponse.json({});
    });
    const closeToast = vi.fn();
    pendingDeletes.hide(item(1), closeToast);
    expect(pendingDeletes.isUndoable('l1')).toBe(true);
    pendingDeletes.undo('l1');
    expect(closeToast).toHaveBeenCalledTimes(1);
    expect(hiddenIds()).toEqual([]);

    pendingDeletes.hide(item(2));
    const before = pendingDeletes.getSnapshot();
    pendingDeletes.send('l2', callbacks().cb);
    // Sending is a change subscribers see (no more Undo on the lecture page).
    expect(pendingDeletes.getSnapshot()).not.toBe(before);
    expect(pendingDeletes.isUndoable('l2')).toBe(false);
    pendingDeletes.undo('l2');
    expect(hiddenIds()).toEqual(['l2']);
  });
});
