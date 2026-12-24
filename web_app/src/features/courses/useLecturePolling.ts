import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { useToast, type ToastOptions } from '../../shared/ui/Toast';
import type { CourseLecture, LectureStatus } from './api';
import { lectureWatch, type WatchedLecture } from './lectureWatch';

/**
 * The status checks for the lectures a page shows (lectureWatch). `scope`: 'course' when they are
 * the course's whole list, 'lecture' for one lecture's page. When one of them becomes READY or
 * FAILED its row is updated in the cache and `onSettled` is called (the page announces it).
 * Returns isStuck(lecture), checkFailed(lecture) and checkAgain(lectureId).
 */
export function useLecturePolling(
  courseId: string,
  lectures: readonly CourseLecture[],
  onSettled: (lecture: { lectureId: string; lectureName: string }, status: LectureStatus) => void,
  scope: 'course' | 'lecture' = 'course',
) {
  useSyncExternalStore(lectureWatch.subscribe, lectureWatch.getVersion);
  useSummaryWatch();
  useEffect(() => lectureWatch.sync(courseId, lectures, scope === 'course'), [courseId, lectures, scope]);

  const settled = useEffectEvent((lecture: WatchedLecture, status: LectureStatus) => {
    const mine = scope === 'course' ? lecture.courseId === courseId : lectures.some((l) => l.lecture_id === lecture.lectureId);
    if (mine) onSettled({ lectureId: lecture.lectureId, lectureName: lecture.name }, status);
  });
  useEffect(() => lectureWatch.onSettled((lecture, status) => settled(lecture, status)), []);

  return { isStuck: lectureWatch.isStuck, checkFailed: lectureWatch.checkFailed, checkAgain: lectureWatch.checkAgain };
}

/**
 * The "summary ready" toast on screen, if any. Polling checks lectures one at a time, seconds apart,
 * so summaries that finished together are found a few seconds apart: while this toast is open it
 * takes in the next ones ("3 summaries are ready") instead of a toast each.
 */
// Per toast provider (its API object): a new provider (tests) has its own toast ids.
const openReadyToasts = new WeakMap<ReturnType<typeof useToast>, { id: number; items: WatchedLecture[] }>();

/**
 * For every courses page (My courses, course, lecture): keeps the status checks running while it
 * is open, and shows "Summary of X is ready" when a lecture seen processing during this visit
 * becomes ready. One toast for several; "Read it" opens the lecture.
 */
export function useSummaryWatch() {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const queryClient = useQueryClient();

  useEffect(() => lectureWatch.attach(queryClient), [queryClient]);

  const show = useEffectEvent((found: WatchedLecture[]) => {
    const open = openReadyToasts.get(toast);
    const earlier = open?.items ?? [];
    const ready = [...earlier, ...found.filter((l) => !earlier.some((e) => e.lectureId === l.lectureId))];
    const [first] = ready;
    let options: ToastOptions;
    if (ready.length === 1) {
      const url = `/courses/${first.courseId}/lectures/${first.lectureId}`;
      options = {
        tone: 'success',
        message: t('lectures.readyToast.one', { name: first.name }),
        action: { label: t('lectures.readyToast.read'), icon: 'menuBook', onClick: () => void navigate(url) },
      };
    } else {
      // Several: their course page lists them all (when they share one and it is not open already).
      const courseUrl = `/courses/${first.courseId}`;
      const oneCourse = ready.every((l) => l.courseId === first.courseId) && pathname !== courseUrl;
      options = {
        tone: 'success',
        message: t('lectures.readyToast.many', { count: ready.length }),
        action: oneCourse ? { label: t('lectures.readyToast.show'), icon: 'arrowForward', onClick: () => void navigate(courseUrl) } : undefined,
      };
    }
    // Still open: changed in place, with a new countdown (durationMs undefined: the default again).
    if (open && toast.update(open.id, { ...options, action: options.action, durationMs: undefined })) {
      open.items = ready;
      return;
    }
    const entry = { id: 0, items: ready };
    entry.id = toast.show({
      ...options,
      onClose: () => {
        if (openReadyToasts.get(toast) === entry) openReadyToasts.delete(toast);
      },
    });
    openReadyToasts.set(toast, entry);
  });
  useEffect(() => lectureWatch.notify((ready) => show(ready)), []);
}
