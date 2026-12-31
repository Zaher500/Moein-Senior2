import { useEffect, useEffectEvent, useReducer, useState } from 'react';
import { isApiError } from '../../shared/api/errors';
import { LecturePoller, type RowStatus } from '../courses/coursesChunk';
import { getLecture, useRefreshCourses, type AdminLecture } from './courseApi';

/**
 * Asks for each lecture that is still being processed until its state is final or the page is closed, with the pace of
 * the student's pages (LecturePoller). `onFinal`: one of them is ready or has failed.
 */
export function useLectureChecks(lectures: readonly AdminLecture[], onFinal: (lecture: AdminLecture) => void) {
  const refresh = useRefreshCourses();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [poller] = useState(() => new LecturePoller({ onChange: redraw }));

  const check = useEffectEvent(async (id: string) => {
    const courseId = lectures.find((one) => one.lecture_id === id)?.course_id ?? '';
    try {
      const lecture = await getLecture(courseId, id);
      if (lecture.summary_status !== 'PROCESSING') {
        refresh.lecture(lecture);
        onFinal(lecture);
      }
      return lecture.summary_status;
    } catch (error) {
      if (isApiError(error) && error.status === 404) void refresh.all(); // deleted meanwhile
      throw error;
    }
  });
  useEffect(() => {
    poller.setCheck((id) => check(id));
    const onVisibility = () => !document.hidden && poller.resume();
    document.addEventListener('visibilitychange', onVisibility);
    poller.start();
    return () => {
      poller.stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [poller]);
  useEffect(() => {
    poller.setItems(lectures.filter((one) => one.summary_status === 'PROCESSING').map((one) => ({ id: one.lecture_id, createdAt: Date.parse(one.created_at) })));
  }, [poller, lectures]);

  return {
    statusOf: ({ lecture_id: id, summary_status: status }: AdminLecture): RowStatus => (status !== 'PROCESSING' ? status : poller.checkFailed(id) ? 'CHECK_FAILED' : poller.isStuck(id) ? 'STUCK' : status),
    checkAgain: (id: string) => poller.checkNow(id),
  };
}
