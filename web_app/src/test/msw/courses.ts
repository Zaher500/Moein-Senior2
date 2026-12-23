import { HttpResponse, http } from 'msw/http';
import type { CourseSummary, LecturePreview } from '../../features/courses/api';

// An in-memory Course service for tests, shaped like Course_Lecture_service/Course/views.py
// (quirks included: create/edit answer lectures [] and lecture_count 0). Seed it with
// seedCourses(); it is emptied after every test (test/setup.ts).

let courses: CourseSummary[] = [];
let nextId = 1;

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
  nextId = 1;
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
    return HttpResponse.json({
      message: 'Course and all lectures deleted',
      deleted_course: course.course_name,
      files_deleted: [],
      files_count: 0,
      folder_deleted: false,
    });
  }),
];
