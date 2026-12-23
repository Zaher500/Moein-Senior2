import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useReducer, useState } from 'react';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { getLecture, type CourseLecture, type LectureStatus } from './api';
import { LecturePoller } from './lecturePolling';
import { setLectureStatus } from './queries';

/**
 * Runs the poller for the PROCESSING lectures on the course page. When one becomes READY or FAILED
 * its row is updated in the cache and `onSettled` is called (the page announces it).
 * Returns isStuck(lecture), checkFailed(lecture) and checkAgain(lectureId).
 */
export function useLecturePolling(
  courseId: string,
  lectures: readonly CourseLecture[],
  onSettled: (lecture: { lectureId: string; lectureName: string }, status: LectureStatus) => void,
) {
  const queryClient = useQueryClient();
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [poller] = useState(() => new LecturePoller({ onChange: rerender }));

  // A fresh check every render, so it always uses the latest onSettled (declared before start()).
  useEffect(() => {
    poller.setCheck(async (lectureId) => {
      try {
        const lecture = await getLecture(lectureId);
        if (lecture.summary_status !== 'PROCESSING') {
          setLectureStatus(queryClient, courseId, lectureId, lecture.summary_status);
          onSettled({ lectureId, lectureName: lecture.lecture_name }, lecture.summary_status);
        }
        return lecture.summary_status;
      } catch (error) {
        // Deleted elsewhere: refresh the list, which drops it from the poller.
        if (isApiError(error) && error.status === 404) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.courses.lectures(courseId) });
        }
        throw error;
      }
    });
  });

  const processing = useMemo(
    () =>
      lectures
        .filter((l) => l.summary_status === 'PROCESSING')
        .map((l) => ({ id: l.lecture_id, createdAt: Date.parse(l.created_at) })),
    [lectures],
  );

  useEffect(() => {
    poller.start();
    const onVisibility = () => {
      if (!document.hidden) poller.resume();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      poller.stop();
    };
  }, [poller]);

  useEffect(() => poller.setItems(processing), [poller, processing]);

  return {
    isStuck: (lecture: CourseLecture) => lecture.summary_status === 'PROCESSING' && poller.isStuck(lecture.lecture_id),
    checkFailed: (lecture: CourseLecture) =>
      lecture.summary_status === 'PROCESSING' && poller.checkFailed(lecture.lecture_id),
    checkAgain: (lectureId: string) => poller.checkNow(lectureId),
  };
}
