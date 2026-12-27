// What a quiz can be made from, in this one place: the lecture pages, the form for a file and every text use it.

const NAMES = { pdf: 'PDF', docx: 'Word', pptx: 'PowerPoint' };
const TYPES: Record<QuizFrom, Array<keyof typeof NAMES>> = {
  /** Quiz_Generator_service/quiz/services/file_extractor.py */
  lecture: ['pdf', 'docx', 'pptx'],
  /**
   * The Quiz service reads PowerPoint here too, but the gateway refuses it (UPLOAD_RULES["QUIZ"] in
   * api_gateway/gateway/middleware/file_validation.py). When it no longer does, add 'pptx' to this line.
   */
  file: ['pdf', 'docx'],
};
/** The files of lectures, or one the student uploads for a quiz. */
export type QuizFrom = 'lecture' | 'file';
/** The gateway's limit for an uploaded file. */
export const MAX_FILE_MB = 20;

export const ACCEPT = TYPES.file.map((extension) => `.${extension}`).join();
/** "PDF أو Word", "PDF or Word". */
export const typeNames = (from: QuizFrom, language: string) => new Intl.ListFormat(language, { type: 'disjunction' }).format(TYPES[from].map((extension) => NAMES[extension]));

/** Why no quiz can be made from a file with this name. `oldFile`: a Word or PowerPoint file, but one from before 2007. */
export function refusedType(from: QuizFrom, filename: string | null | undefined): 'fileType' | 'oldFile' | undefined {
  const extension = /\.([^.]+)$/.exec(filename ?? '')?.[1].toLowerCase() ?? '';
  if ((TYPES[from] as string[]).includes(extension)) return undefined;
  return extension === 'doc' || (extension === 'ppt' && TYPES[from].includes('pptx')) ? 'oldFile' : 'fileType';
}

/** Why no quiz can be made from this lecture; undefined when one can. */
export const lectureReason = (lecture: { filename: string | null; has_file: boolean; file_exists: boolean }): 'fileType' | 'oldFile' | 'noFile' | undefined =>
  lecture.has_file && lecture.file_exists ? refusedType('lecture', lecture.filename) : 'noFile';
