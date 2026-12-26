// What a quiz can be made from, in this one place: the lecture pages, the form for a file and every text use it.
// The Quiz service reads these types (quiz/services/file_extractor.py); the gateway checks an uploaded file for
// the same ones (gateway/middleware/file_validation.py). When PowerPoint works there, add it here.

const TYPES = { pdf: 'PDF', docx: 'Word' } as const;

export const canQuiz = (extension: string) => extension in TYPES;
export const ACCEPT = Object.keys(TYPES).map((extension) => `.${extension}`).join();
/** "PDF أو Word", "PDF or Word". */
export const typeNames = (language: string) => new Intl.ListFormat(language, { type: 'disjunction' }).format(Object.values(TYPES));
/** The gateway's limit. */
export const MAX_FILE_MB = 20;
