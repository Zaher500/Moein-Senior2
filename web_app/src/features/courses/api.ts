import { request, requestBlob, uploadWithProgress, type UploadOptions } from '../../shared/api/client';

// Course & Lecture service (through the gateway) and the Summarizer's export routes.
// Shapes follow Course_Lecture_service/Course/views.py and serializers.py as they are on
// `development`, quirks included (see the notes on each type).

export type LectureStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

/** One lecture as embedded in the courses list (at most 3 per course, in no particular order). */
export interface LecturePreview {
  lecture_id: string;
  lecture_name: string;
  has_file: boolean;
  created_at: string;
}

/** GET /api/courses/ item. */
export interface CourseSummary {
  course_id: string;
  course_name: string;
  course_teacher: string | null;
  lecture_count: number;
  lectures: LecturePreview[];
  created_at: string;
}

/**
 * Course as returned by create / edit (and GET /api/courses/<id>/). These responses always say
 * `lectures: []` and `lecture_count: 0` (the serializer gets no request), so only the fields below
 * are trusted and the response is never written into the cache.
 */
export interface Course {
  course_id: string;
  course_name: string;
  course_teacher: string | null;
  created_at: string;
}

export interface CourseInput {
  course_name: string;
  /** '' for none: the backend stores '' when it is missing. */
  course_teacher: string;
}

/** Lecture as serialized by LectureSerializer (upload and rename responses). */
export interface Lecture {
  lecture_id: string;
  student_id: string;
  course_id: string;
  lecture_name: string;
  summary_status: LectureStatus;
  course_info: { course_id: string; course_name: string };
  created_at: string;
  updated_at: string;
}

/**
 * Lecture in GET /api/courses/<id>/lectures/. `file_url` there is absolute and built from the
 * Course service's GATEWAY_URL (an ngrok host by default): only its /api/media/... path is used
 * (lectureFiles.mediaPath), fetched from our own API base.
 */
export interface CourseLecture extends Lecture {
  course_name: string;
  file_url: string | null;
  /** Stored file name: "<uuid>.<ext>". The original file name is not kept by the backend. */
  filename: string | null;
  has_file: boolean;
  file_exists: boolean;
  detail_url: string;
}

export interface CourseLecturesResponse {
  course: Course & { lecture_count: number };
  lectures: CourseLecture[];
  count: number;
}

/** GET /api/lectures/<id>/. This call is also what moves summary_status from PROCESSING to READY. */
export interface LectureDetail extends Lecture {
  course: { course_id: string; course_name: string; course_teacher: string | null };
  /** Relative "/api/media/<student>/<course>/<uuid>.<ext>/" (ownership-checked), or null when the file is missing. */
  file_url: string | null;
  has_file: boolean;
  file_exists: boolean;
}

export interface LectureSummary {
  lecture_id: string;
  /** Markdown. */
  summary: string | null;
}

export type SummaryExportFormat = 'pdf' | 'word';

// Ids come from the URL or the backend; encoding keeps a malformed one from changing the path.
const seg = encodeURIComponent;

/** Course and lecture deletes wait for RAG (up to ~10 s, then 503); allow more than the default 20 s. */
const DELETE_TIMEOUT_MS = 30_000;
/** Lecture detail and summary can wait on the Summarizer (its own timeout is 60 s). */
const LECTURE_DETAIL_TIMEOUT_MS = 30_000;

// ---- Courses ----------------------------------------------------------------------------------

export function listCourses(signal?: AbortSignal) {
  return request<{ count: number; courses: CourseSummary[] }>('/api/courses/', { signal });
}

export function createCourse(input: CourseInput) {
  return request<Course>('/api/courses/create/', { method: 'POST', json: input });
}

/** PUT with partial semantics on the backend. */
export function updateCourse(courseId: string, input: CourseInput) {
  return request<Course>(`/api/courses/${seg(courseId)}/edit/`, { method: 'PUT', json: input });
}

/** 503 `{error: "Could not remove lecture content from search. Try again."}` when RAG is down: nothing deleted. */
export function deleteCourse(courseId: string) {
  return request<{ message: string; deleted_course: string }>(`/api/courses/${seg(courseId)}/delete/`, {
    method: 'DELETE',
    timeoutMs: DELETE_TIMEOUT_MS,
  });
}

export function getCourseLectures(courseId: string, signal?: AbortSignal) {
  return request<CourseLecturesResponse>(`/api/courses/${seg(courseId)}/lectures/`, { signal });
}

// ---- Lectures ---------------------------------------------------------------------------------

export function uploadLecture(
  courseId: string,
  input: { lectureName: string; file: File },
  options: Pick<UploadOptions, 'signal' | 'onProgress' | 'onBodySent'> = {},
) {
  const form = new FormData();
  form.append('lecture_name', input.lectureName);
  form.append('file', input.file);
  return uploadWithProgress<{ message: string; lecture: Lecture; file_saved_as: string }>(
    `/api/courses/${seg(courseId)}/lectures/upload/`,
    form,
    options,
  );
}

export function renameLecture(courseId: string, lectureId: string, lectureName: string) {
  return request<{ message: string; old_name: string; new_name: string; lecture: Lecture }>(
    `/api/courses/${seg(courseId)}/lectures/${seg(lectureId)}/update-name/`,
    { method: 'PUT', json: { lecture_name: lectureName } },
  );
}

/** Same 503 rule as deleteCourse. */
export function deleteLecture(courseId: string, lectureId: string) {
  return request<{ message: string; deleted_lecture: string }>(
    `/api/courses/${seg(courseId)}/lectures/${seg(lectureId)}/delete/`,
    { method: 'DELETE', timeoutMs: DELETE_TIMEOUT_MS },
  );
}

export function getLecture(lectureId: string, signal?: AbortSignal) {
  return request<LectureDetail>(`/api/lectures/${seg(lectureId)}/`, { signal, timeoutMs: LECTURE_DETAIL_TIMEOUT_MS });
}

/** 409 `{error, summary_status}` while the summary is not READY; 503 when the Summarizer fails. */
export function getLectureSummary(lectureId: string, signal?: AbortSignal) {
  return request<LectureSummary>(`/api/lectures/${seg(lectureId)}/summary/`, { signal, timeoutMs: LECTURE_DETAIL_TIMEOUT_MS });
}

/** The lecture's file. `fileUrl` is an /api/media/... path (see lectureFiles.mediaPath). */
export function fetchLectureFile(fileUrl: string, options: { signal?: AbortSignal; maxBytes?: number } = {}) {
  return requestBlob(fileUrl, options);
}

/** Summary as PDF or Word, generated by the Summarizer (404 when there is no summary). */
export function exportSummary(lectureId: string, format: SummaryExportFormat, signal?: AbortSignal) {
  return requestBlob(`/api/summarize/summary/${seg(lectureId)}/${format}/`, { signal });
}
