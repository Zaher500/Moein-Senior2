import { expect, it } from 'vitest';
import { ACCEPT, lectureReason, MAX_FILE_MB, typeNames } from './fileTypes';

it('a lecture or an uploaded file: PDF, Word and PowerPoint; an old format and other types say which', () => {
  const reason = (filename: string | null, file_exists = true) => lectureReason({ filename, has_file: true, file_exists });
  expect(['a.pdf', 'a.DOCX', 'a.b.pptx'].map((name) => reason(name))).toEqual([undefined, undefined, undefined]);
  expect(['a.doc', 'a.PPT'].map((name) => reason(name))).toEqual(['oldWord', 'oldSlides']);
  expect(['a.txt', 'pdf', '', null].map((name) => reason(name))).toEqual(['fileType', 'fileType', 'fileType', 'fileType']);
  expect(reason('a.pptx', false)).toBe('noFile');
  // As in the gateway: UPLOAD_RULES["QUIZ"].
  expect([ACCEPT, MAX_FILE_MB]).toEqual(['.pdf,.docx,.pptx', 20]);
  expect(typeNames('en')).toBe('PDF, Word, or PowerPoint');
  expect(typeNames('ar')).toBe('PDF أو Word أو PowerPoint');
});
