import { useQuery, useQueryClient } from '@tanstack/react-query';
import { request, requestBlob, uploadWithProgress, type UploadOptions } from '../../shared/api/client';
import { ApiError } from '../../shared/api/errors';
import type { CourseInput, Lecture } from '../courses/api';
import { noting } from './api';
import { useCan, wasRefused, type Permission } from './permissions';

// A student's courses and lectures for admins, in the Course service (admin_course_views.py, admin_lecture_views.py,
// admin_lecture_upload.py; web-app @ d9eb379).

export interface AdminCourse {
  course_id: string;
  student_id: string;
  course_name: string;
  course_teacher: string | null;
  lecture_count: number;
  created_at: string;
}
/** Without the name or the type of the file: the type comes with the file. */
export interface AdminLecture extends Lecture {
  has_file: boolean;
}

/** Deletes wait for RAG, and a lecture that is being processed for the Summarizer. */
const SLOW_MS = 30_000;
const BASE = '/api/courses/admin/';
const coursePath = (courseId: string) => `${BASE}${encodeURIComponent(courseId)}/`;
const coursesPath = (studentId: string) => `${BASE}students/${encodeURIComponent(studentId)}/`;
const lecturePath = (courseId: string, lectureId: string) => `${coursePath(courseId)}lectures/${encodeURIComponent(lectureId)}/`;

/** What was refused is not sent again, also when the next one was waiting already (the checks of several lectures). */
const ask = <T>(permission: Permission, send: () => Promise<T>): Promise<T> =>
  wasRefused(permission) ? Promise.reject(new ApiError({ status: 403, message: 'Refused before' })) : noting(permission, send);

export const createCourse = (studentId: string, json: CourseInput) => ask('CREATE_COURSES', () => request<AdminCourse>(coursesPath(studentId), { method: 'POST', json }));
export const editCourse = (courseId: string, json: CourseInput) => ask('EDIT_COURSES', () => request<AdminCourse>(coursePath(courseId), { method: 'PATCH', json }));
export const deleteCourse = (courseId: string) => ask('DELETE_COURSES', () => request(coursePath(courseId), { method: 'DELETE', timeoutMs: SLOW_MS }));

export function uploadLecture(courseId: string, { lectureName, file }: { lectureName: string; file: File }, options?: UploadOptions) {
  const form = new FormData();
  form.append('lecture_name', lectureName);
  form.append('file', file);
  return ask('CREATE_COURSES', () => uploadWithProgress<{ lecture: AdminLecture }>(`${coursePath(courseId)}lectures/`, form, options));
}
/** This one also asks the Summarizer how far the lecture is; the list does not. */
export const getLecture = (courseId: string, lectureId: string) => ask('VIEW_COURSES', () => request<AdminLecture>(lecturePath(courseId, lectureId), { timeoutMs: SLOW_MS }));
export const renameLecture = (courseId: string, lectureId: string, name: string) =>
  ask('EDIT_COURSES', () => request<AdminLecture>(lecturePath(courseId, lectureId), { method: 'PATCH', json: { lecture_name: name } }));
export const deleteLecture = (courseId: string, lectureId: string) => ask('DELETE_COURSES', () => request(lecturePath(courseId, lectureId), { method: 'DELETE', timeoutMs: SLOW_MS }));
export const getLectureFile = (courseId: string, lectureId: string, { signal, download }: { signal: AbortSignal; download?: boolean }) =>
  ask('VIEW_COURSES', () => requestBlob(`${lecturePath(courseId, lectureId)}file/`, { signal, query: download ? { download: '1' } : undefined }));

const TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};
/** '' when the type is not one of ours. */
export const extensionOf = (file: Blob) => TYPES[file.type.split(';')[0]] ?? '';

// ---- Queries. As in queries.ts: nothing asks again after a 403.

const keys = {
  all: ['admin', 'courses'] as const,
  of: (studentId: string) => ['admin', 'courses', 'of', studentId] as const,
  one: (courseId: string) => ['admin', 'courses', 'one', courseId] as const,
  lectures: (courseId: string) => ['admin', 'courses', 'lectures', courseId] as const,
};
const FRESH = { networkMode: 'always', staleTime: 0 } as const;

export const useStudentCourses = (studentId: string) =>
  useQuery({
    ...FRESH,
    queryKey: keys.of(studentId),
    queryFn: async ({ signal }) => (await ask('VIEW_COURSES', () => request<{ courses: AdminCourse[] }>(coursesPath(studentId), { signal }))).courses,
    enabled: useCan()('VIEW_COURSES'),
  });

/** Known already when the page is opened from the student's. */
export function useCourse(studentId: string, courseId: string) {
  const client = useQueryClient();
  return useQuery<AdminCourse>({
    ...FRESH,
    queryKey: keys.one(courseId),
    queryFn: ({ signal }) => ask('VIEW_COURSES', () => request<AdminCourse>(coursePath(courseId), { signal })),
    enabled: useCan()('VIEW_COURSES'),
    placeholderData: () => client.getQueryData<AdminCourse[]>(keys.of(studentId))?.find((course) => course.course_id === courseId),
  });
}

export const useLectures = (courseId: string) =>
  useQuery({
    ...FRESH,
    queryKey: keys.lectures(courseId),
    queryFn: async ({ signal }) => (await ask('VIEW_COURSES', () => request<{ lectures: AdminLecture[] }>(`${coursePath(courseId)}lectures/`, { signal }))).lectures,
    enabled: useCan()('VIEW_COURSES'),
  });

export function useRefreshCourses() {
  const client = useQueryClient();
  return {
    all: () => client.invalidateQueries({ queryKey: keys.all }),
    lecture: (lecture: AdminLecture) =>
      client.setQueryData<AdminLecture[]>(keys.lectures(lecture.course_id), (all) => all?.map((one) => (one.lecture_id === lecture.lecture_id ? lecture : one))),
    /** Deleted. Its own page is still open for a moment: only the student's list is asked for. */
    withoutCourse: ({ course_id: id, student_id: studentId }: AdminCourse) => {
      client.setQueryData<AdminCourse[]>(keys.of(studentId), (all) => all?.filter((one) => one.course_id !== id));
      return client.invalidateQueries({ queryKey: keys.of(studentId) });
    },
    withoutLecture: (lecture: AdminLecture) => {
      client.setQueryData<AdminLecture[]>(keys.lectures(lecture.course_id), (all) => all?.filter((one) => one.lecture_id !== lecture.lecture_id));
      return client.invalidateQueries({ queryKey: keys.all });
    },
  };
}
