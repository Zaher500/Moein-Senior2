import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import {
  createCourse,
  deleteCourse,
  getCourseLectures,
  listCourses,
  renameLecture,
  updateCourse,
  type CourseInput,
  type CourseLecturesResponse,
  type CourseSummary,
  type LectureStatus,
} from './api';
import { pendingDeletes } from './pendingDeletes';

// Cache rules for courses:
// - Writes are never optimistic: dialogs wait for the server, then the list is refetched.
// - Create/edit responses are never written into the cache (they report lecture_count 0).

const byNewest = (a: { created_at: string }, b: { created_at: string }) => Date.parse(b.created_at) - Date.parse(a.created_at);

/** The backend returns courses and their lecture previews in no fixed order: newest first here. */
export function sortCourses(data: { courses: CourseSummary[] }): CourseSummary[] {
  return [...data.courses]
    .sort(byNewest)
    .map((course) => ({ ...course, lectures: [...course.lectures].sort(byNewest) }));
}

export function useCourses() {
  return useQuery({
    queryKey: queryKeys.courses.list(),
    queryFn: ({ signal }) => listCourses(signal),
    select: sortCourses,
  });
}

export function useCreateCourse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CourseInput) => createCourse(input),
    // Returned promise: the dialog stays busy until the list shows the new course.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.courses.list() }),
  });
}

export function useUpdateCourse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ courseId, input }: { courseId: string; input: CourseInput }) => updateCourse(courseId, input),
    // The list and the course page both show the name and teacher.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.courses.all }),
    onError: (error) => {
      // Deleted elsewhere: refresh so it disappears from the list.
      if (isApiError(error) && error.status === 404) void queryClient.invalidateQueries({ queryKey: queryKeys.courses.list() });
    },
  });
}

export function useDeleteCourse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (courseId: string) => {
      // Its lectures go with it: their own pending deletes (undo window) are not sent.
      pendingDeletes.cancelCourse(courseId);
      try {
        await deleteCourse(courseId);
      } catch (error) {
        // Already gone (e.g. a retry after a timeout whose first attempt did delete it): that is the goal.
        if (isApiError(error) && error.status === 404) return;
        throw error;
      }
    },
    onSuccess: (_data, courseId) => {
      // Remove the card at once; the refetch below confirms it.
      queryClient.setQueryData<{ count: number; courses: CourseSummary[] }>(queryKeys.courses.list(), (old) => {
        if (!old) return old;
        const courses = old.courses.filter((c) => c.course_id !== courseId);
        return { count: courses.length, courses };
      });
      queryClient.removeQueries({ queryKey: queryKeys.courses.one(courseId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.courses.list() });
    },
  });
}

// ---- Course page ------------------------------------------------------------------------------

/** The course header and its lectures, oldest first (the backend orders them by created_at). */
export function useCourseLectures(courseId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.courses.lectures(courseId),
    queryFn: ({ signal }) => getCourseLectures(courseId, signal),
    enabled,
  });
}

function updateLecturesCache(queryClient: QueryClient, courseId: string, update: (data: CourseLecturesResponse) => CourseLecturesResponse) {
  queryClient.setQueryData<CourseLecturesResponse>(queryKeys.courses.lectures(courseId), (old) => (old ? update(old) : old));
}

/** A poll found a new status: update the row without refetching the list. */
export function setLectureStatus(queryClient: QueryClient, courseId: string, lectureId: string, status: LectureStatus) {
  updateLecturesCache(queryClient, courseId, (data) => ({
    ...data,
    lectures: data.lectures.map((l) => (l.lecture_id === lectureId ? { ...l, summary_status: status } : l)),
  }));
}

/** A lecture delete went through: drop it from the course page and the courses list, then confirm. */
export function removeLectureFromCaches(queryClient: QueryClient, courseId: string, lectureId: string) {
  updateLecturesCache(queryClient, courseId, (data) => {
    const lectures = data.lectures.filter((l) => l.lecture_id !== lectureId);
    return { ...data, lectures, count: lectures.length, course: { ...data.course, lecture_count: lectures.length } };
  });
  queryClient.setQueryData<{ count: number; courses: CourseSummary[] }>(queryKeys.courses.list(), (old) =>
    old
      ? {
          ...old,
          courses: old.courses.map((c) =>
            c.course_id === courseId
              ? { ...c, lecture_count: Math.max(0, c.lecture_count - 1), lectures: c.lectures.filter((l) => l.lecture_id !== lectureId) }
              : c,
          ),
        }
      : old,
  );
  void queryClient.invalidateQueries({ queryKey: queryKeys.courses.all });
}

export function useRenameLecture(courseId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ lectureId, name }: { lectureId: string; name: string }) => renameLecture(courseId, lectureId, name),
    onSuccess: (_data, { lectureId, name }) => {
      updateLecturesCache(queryClient, courseId, (data) => ({
        ...data,
        lectures: data.lectures.map((l) => (l.lecture_id === lectureId ? { ...l, lecture_name: name } : l)),
      }));
      // The courses list shows lecture names too.
      return queryClient.invalidateQueries({ queryKey: queryKeys.courses.all });
    },
    onError: (error) => {
      // Deleted elsewhere: refresh so the row disappears.
      if (isApiError(error) && error.status === 404) void queryClient.invalidateQueries({ queryKey: queryKeys.courses.lectures(courseId) });
    },
  });
}
