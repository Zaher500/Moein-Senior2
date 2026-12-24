import { HttpResponse, http } from 'msw/http';
import type { CourseLecture, CourseSummary, LecturePreview, LectureStatus } from '../../features/courses/api';

// An in-memory Course service for tests, shaped like Course_Lecture_service/Course/views.py
// (quirks included: create/edit answer lectures [] and lecture_count 0). Seed it with
// seedCourses(); it is emptied after every test (test/setup.ts).

let courses: CourseSummary[] = [];
let lectures: CourseLecture[] = [];
/** Summary Markdown by lecture id (the Summarizer's side). */
let summaries = new Map<string, string>();

let nextId = 1;
const STUDENT = '20000000-0000-4000-8000-000000000001';

export function makeLecturePreview(overrides: Partial<LecturePreview> = {}): LecturePreview {
  const n = nextId++;
  return {
    lecture_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    lecture_name: `Lecture ${n}`,
    has_file: true,
    created_at: new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString(),
    ...overrides,
  };
}

export function makeCourse(overrides: Partial<CourseSummary> = {}): CourseSummary {
  const n = nextId++;
  const lectures = overrides.lectures ?? [];
  return {
    course_id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    course_name: `Course ${n}`,
    course_teacher: '',
    lecture_count: lectures.length,
    lectures,
    created_at: new Date(Date.UTC(2026, 11, 1, 9, n)).toISOString(),
    ...overrides,
  };
}

export function seedCourses(list: CourseSummary[]): void {
  courses = list.map((c) => ({ ...c }));
}

export function storedCourses(): CourseSummary[] {
  return courses;
}

export function resetCourseDb(): void {
  courses = [];
  lectures = [];
  summaries = new Map();
  nextId = 1;
}

/** A full lecture record of `course` (what GET /api/courses/<id>/lectures/ lists). */
export function makeLecture(course: Pick<CourseSummary, 'course_id' | 'course_name'>, overrides: Partial<CourseLecture> = {}): CourseLecture {
  const n = nextId++;
  const lectureId = overrides.lecture_id ?? `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const fileName = `${lectureId}.pdf`;
  const createdAt = overrides.created_at ?? new Date(Date.UTC(2026, 11, 2, 10, n)).toISOString();
  return {
    lecture_id: lectureId,
    student_id: STUDENT,
    course_id: course.course_id,
    lecture_name: `Lecture ${n}`,
    summary_status: 'READY',
    course_info: { course_id: course.course_id, course_name: course.course_name },
    created_at: createdAt,
    updated_at: createdAt,
    course_name: course.course_name,
    file_url: `https://example.ngrok-free.app/api/media/${STUDENT}/${course.course_id}/${fileName}/`,
    filename: fileName,
    has_file: true,
    file_exists: true,
    detail_url: `/api/lectures/${lectureId}/`,
    ...overrides,
  };
}

/** The summary GET /api/lectures/<id>/summary/ returns (and the exports use) for a READY lecture. */
export function setStoredSummary(lectureId: string, markdown: string): void {
  summaries.set(lectureId, markdown);
}

/** The bytes served for every lecture file. */
export const FAKE_FILE_BYTES = new TextEncoder().encode('%PDF-1.4 fake lecture file');

/** Stores lectures and updates their courses' count and previews (as the courses list would show them). */
export function seedLectures(list: CourseLecture[]): void {
  lectures.push(...list.map((l) => ({ ...l })));
  for (const courseId of new Set(list.map((l) => l.course_id))) syncCourse(courseId);
}

export function storedLectures(): CourseLecture[] {
  return lectures;
}

/** What the backend would now return for this lecture (e.g. READY once its summary exists). */
export function setStoredStatus(lectureId: string, status: LectureStatus): void {
  const lecture = lectures.find((l) => l.lecture_id === lectureId);
  if (lecture) lecture.summary_status = status;
}

function syncCourse(courseId: string) {
  const course = courses.find((c) => c.course_id === courseId);
  if (!course) return;
  const own = lectures.filter((l) => l.course_id === courseId);
  course.lecture_count = own.length;
  course.lectures = own.slice(0, 3).map((l) => ({ lecture_id: l.lecture_id, lecture_name: l.lecture_name, has_file: l.has_file, created_at: l.created_at }));
}

const byCreated = (a: CourseLecture, b: CourseLecture) => Date.parse(a.created_at) - Date.parse(b.created_at);

/** Reads the multipart body as text (MSW's formData() rejects jsdom's File objects). */
function readMultipart(body: string): { lectureName?: string; fileName?: string; fileSize: number } {
  const result: { lectureName?: string; fileName?: string; fileSize: number } = { fileSize: 0 };
  for (const part of body.split(/\r\n--[^\r\n]*/)) {
    const [head, ...rest] = part.split('\r\n\r\n');
    const value = rest.join('\r\n\r\n');
    if (/name="lecture_name"/.test(head)) result.lectureName = value;
    const file = head.match(/name="file"; filename="([^"]*)"/);
    if (file) {
      result.fileName = file[1];
      result.fileSize = value.length;
    }
  }
  return result;
}

/** LectureSerializer fields only (upload and rename answers). */
function lectureOut(l: CourseLecture) {
  return {
    lecture_id: l.lecture_id,
    student_id: l.student_id,
    course_id: l.course_id,
    lecture_name: l.lecture_name,
    summary_status: l.summary_status,
    course_info: l.course_info,
    created_at: l.created_at,
    updated_at: l.updated_at,
  };
}

/** What create/edit return: the serializer has no request, so no lectures and a count of 0. */
function writeResponse(course: CourseSummary) {
  return { ...course, lectures: [], lecture_count: 0 };
}

function validate(body: Record<string, unknown>, partial: boolean): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const name = body.course_name;
  if (!partial || name !== undefined) {
    if (typeof name !== 'string' || name === '') errors.course_name = ['This field may not be blank.'];
    else if (name.length > 200) errors.course_name = ['Ensure this field has no more than 200 characters.'];
  }
  const teacher = body.course_teacher;
  if (typeof teacher === 'string' && teacher.length > 100) {
    errors.course_teacher = ['Ensure this field has no more than 100 characters.'];
  }
  return errors;
}

const notFound = () => HttpResponse.json({ error: 'Course not found' }, { status: 404 });

export const courseHandlers = [
  http.get('*/api/courses/', () => HttpResponse.json({ count: courses.length, courses })),

  http.post('*/api/courses/create/', async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    const errors = validate(body, false);
    if (Object.keys(errors).length > 0) return HttpResponse.json(errors, { status: 400 });
    const course = makeCourse({
      course_name: body.course_name as string,
      course_teacher: (body.course_teacher as string | undefined) ?? '',
      created_at: new Date().toISOString(),
    });
    courses.push(course);
    return HttpResponse.json(writeResponse(course), { status: 201 });
  }),

  http.put('*/api/courses/:courseId/edit/', async ({ request, params }) => {
    const course = courses.find((c) => c.course_id === params.courseId);
    if (!course) return notFound();
    const body = (await request.json()) as Record<string, unknown>;
    const errors = validate(body, true);
    if (Object.keys(errors).length > 0) return HttpResponse.json(errors, { status: 400 });
    if (typeof body.course_name === 'string') course.course_name = body.course_name;
    if (typeof body.course_teacher === 'string') course.course_teacher = body.course_teacher;
    return HttpResponse.json(writeResponse(course));
  }),

  http.delete('*/api/courses/:courseId/delete/', ({ params }) => {
    const course = courses.find((c) => c.course_id === params.courseId);
    if (!course) return notFound();
    courses = courses.filter((c) => c !== course);
    lectures = lectures.filter((l) => l.course_id !== course.course_id);
    return HttpResponse.json({
      message: 'Course and all lectures deleted',
      deleted_course: course.course_name,
      files_deleted: [],
      files_count: 0,
      folder_deleted: false,
    });
  }),

  // ---- Lectures (Course/views.py: get_course_lectures, upload_lecture, update_lecture_name,
  // delete_lecture, get_lecture) ----

  http.get('*/api/courses/:courseId/lectures/', ({ params }) => {
    const course = courses.find((c) => c.course_id === params.courseId);
    if (!course) return notFound();
    const own = lectures.filter((l) => l.course_id === course.course_id).sort(byCreated);
    return HttpResponse.json({
      course: { course_id: course.course_id, course_name: course.course_name, course_teacher: course.course_teacher, created_at: course.created_at, lecture_count: own.length },
      lectures: own,
      count: own.length,
    });
  }),

  http.post('*/api/courses/:courseId/lectures/upload/', async ({ request, params }) => {
    const course = courses.find((c) => c.course_id === params.courseId);
    if (!course) return HttpResponse.json({ error: 'Course not found or access denied' }, { status: 404 });
    const { lectureName, fileName } = readMultipart(await request.text());
    if (!lectureName) return HttpResponse.json({ lecture_name: ['This field is required.'] }, { status: 400 });
    if (lectureName.length > 200) return HttpResponse.json({ lecture_name: ['Lecture name cannot exceed 200 characters.'] }, { status: 400 });
    if (!fileName) return HttpResponse.json({ error: 'No file submitted' }, { status: 400 });
    if (!/\.(pdf|docx|pptx)$/i.test(fileName)) return HttpResponse.json({ error: 'Only PDF, Word, and PowerPoint files are allowed' }, { status: 400 });
    const lecture = makeLecture(course, { lecture_name: lectureName, summary_status: 'PROCESSING', created_at: new Date().toISOString() });
    seedLectures([lecture]);
    return HttpResponse.json({ message: 'Lecture uploaded successfully', lecture: lectureOut(lecture), file_saved_as: lecture.filename }, { status: 201 });
  }),

  http.put('*/api/courses/:courseId/lectures/:lectureId/update-name/', async ({ request, params }) => {
    if (!courses.some((c) => c.course_id === params.courseId)) return HttpResponse.json({ error: 'Course not found or access denied' }, { status: 404 });
    const lecture = lectures.find((l) => l.lecture_id === params.lectureId && l.course_id === params.courseId);
    if (!lecture) return HttpResponse.json({ error: 'Lecture not found or access denied' }, { status: 404 });
    const name = ((await request.json()) as { lecture_name?: string }).lecture_name;
    if (!name) return HttpResponse.json({ error: 'lecture_name field is required' }, { status: 400 });
    if (name === lecture.lecture_name) return HttpResponse.json({ error: 'New name is identical to current name' }, { status: 400 });
    const taken = lectures.some((l) => l.course_id === lecture.course_id && l !== lecture && l.lecture_name.toLowerCase() === name.toLowerCase());
    if (taken) return HttpResponse.json({ error: `Lecture name "${name}" already exists in this course` }, { status: 400 });
    const oldName = lecture.lecture_name;
    lecture.lecture_name = name;
    syncCourse(lecture.course_id);
    return HttpResponse.json({ message: 'Lecture name updated successfully', old_name: oldName, new_name: name, lecture: lectureOut(lecture) });
  }),

  http.delete('*/api/courses/:courseId/lectures/:lectureId/delete/', ({ params }) => {
    const lecture = lectures.find((l) => l.lecture_id === params.lectureId && l.course_id === params.courseId);
    if (!lecture) return HttpResponse.json({ error: 'Lecture not found or access denied' }, { status: 404 });
    lectures = lectures.filter((l) => l !== lecture);
    syncCourse(lecture.course_id);
    return HttpResponse.json({ message: 'Lecture deleted successfully', deleted_lecture: lecture.lecture_name });
  }),

  http.get('*/api/lectures/:lectureId/', ({ params }) => {
    const lecture = lectures.find((l) => l.lecture_id === params.lectureId);
    if (!lecture) return HttpResponse.json({ error: 'Lecture not found or access denied' }, { status: 404 });
    const course = courses.find((c) => c.course_id === lecture.course_id);
    return HttpResponse.json({
      ...lectureOut(lecture),
      course: { course_id: lecture.course_id, course_name: course?.course_name ?? '', course_teacher: course?.course_teacher ?? '' },
      file_url: `/api/media/${STUDENT}/${lecture.course_id}/${lecture.filename}/`,
      has_file: true,
      file_exists: true,
    });
  }),

  http.get('*/api/lectures/:lectureId/summary/', ({ params }) => {
    const lecture = lectures.find((l) => l.lecture_id === params.lectureId);
    if (!lecture) return HttpResponse.json({ error: 'Lecture not found or access denied' }, { status: 404 });
    if (lecture.summary_status !== 'READY') {
      return HttpResponse.json({ error: 'Summary is not ready yet', summary_status: lecture.summary_status }, { status: 409 });
    }
    return HttpResponse.json({ lecture_id: lecture.lecture_id, summary: summaries.get(lecture.lecture_id) ?? null });
  }),

  // Course/views.py serve_media_file (ownership-checked). Content-Type comes from the extension.
  http.get('*/api/media/:studentId/:courseId/:fileName/', ({ params }) => {
    const lecture = lectures.find((l) => l.course_id === params.courseId && l.filename === params.fileName);
    if (!lecture) return HttpResponse.json({ error: 'File not found' }, { status: 404 });
    const types: Record<string, string> = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    const ext = String(params.fileName).split('.').pop() ?? '';
    return new HttpResponse(FAKE_FILE_BYTES, {
      headers: {
        'Content-Type': types[ext] ?? 'application/octet-stream',
        'Content-Length': String(FAKE_FILE_BYTES.byteLength),
      },
    });
  }),

  // Summarizer exports (summarization_services): attachments, 404 when there is no summary.
  http.get('*/api/summarize/summary/:lectureId/:format/', ({ params }) => {
    const markdown = summaries.get(String(params.lectureId));
    if (markdown === undefined) return HttpResponse.json({ error: 'Summary not ready' }, { status: 404 });
    const pdf = params.format === 'pdf';
    return new HttpResponse(new TextEncoder().encode(markdown), {
      headers: {
        'Content-Type': pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="summary_${String(params.lectureId)}.${pdf ? 'pdf' : 'docx'}"`,
      },
    });
  }),
];
