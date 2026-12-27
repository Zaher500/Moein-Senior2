// What a quiz can be made from, in this one place: the lecture pages, the form for a file and every text use it.
// The same for a lecture and an uploaded file: quiz/services/file_extractor.py in the Quiz service, and
// UPLOAD_RULES["QUIZ"] in api_gateway/gateway/middleware/file_validation.py.

import { oldOfficeFile } from '../courses/names';

const TYPES = { pdf: 'PDF', docx: 'Word', pptx: 'PowerPoint' };
/** The gateway's limit for an uploaded file. */
export const MAX_FILE_MB = 20;

export const ACCEPT = Object.keys(TYPES).map((extension) => `.${extension}`).join();
/** "PDF أو Word أو PowerPoint". */
export const typeNames = (language: string) => new Intl.ListFormat(language, { type: 'disjunction' }).format(Object.values(TYPES));

/** Why no quiz can be made from a file with this name. `oldWord`, `oldSlides`: the .doc and .ppt from before 2007. */
export function refusedType(filename: string | null | undefined): 'fileType' | 'oldWord' | 'oldSlides' | undefined {
  const extension = /\.([^.]+)$/.exec(filename ?? '')?.[1].toLowerCase() ?? '';
  if (Object.hasOwn(TYPES, extension)) return undefined;
  return oldOfficeFile(filename ?? '') ?? 'fileType';
}

/** Why no quiz can be made from this lecture; undefined when one can. */
export const lectureReason = (lecture: { filename: string | null; has_file: boolean; file_exists: boolean }): 'fileType' | 'oldWord' | 'oldSlides' | 'noFile' | undefined =>
  lecture.has_file && lecture.file_exists ? refusedType(lecture.filename) : 'noFile';
