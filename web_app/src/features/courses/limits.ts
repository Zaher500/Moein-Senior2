// Input limits, matching the backend models (Course_Lecture_service/Course/models.py) where it
// has them. The backend has no file size limit at all; the cap below is ours.

export const COURSE_NAME_MAX = 200;
export const COURSE_TEACHER_MAX = 100;
export const LECTURE_NAME_MAX = 200;

/** Largest lecture file we upload. The gateway buffers whole files, so very large ones are slow. */
export const MAX_LECTURE_FILE_BYTES = 50 * 1024 * 1024;

/** The only types the Course service can process (it picks the extractor by extension). */
export const LECTURE_FILE_EXTENSIONS = ['.pdf', '.docx', '.pptx'] as const;
