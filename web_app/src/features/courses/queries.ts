import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { createCourse, deleteCourse, listCourses, updateCourse, type CourseInput, type CourseSummary } from './api';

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
