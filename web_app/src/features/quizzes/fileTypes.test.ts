import { expect, it } from 'vitest';
import { ACCEPT, lectureReason, refusedType, typeNames } from './fileTypes';

it('a lecture: PDF, Word and PowerPoint; an old format and other types say which', () => {
  const reason = (filename: string | null, file_exists = true) => lectureReason({ filename, has_file: true, file_exists });
  expect(['a.pdf', 'a.DOCX', 'a.b.pptx'].map((name) => reason(name))).toEqual([undefined, undefined, undefined]);
  expect(['a.doc', 'a.PPT'].map((name) => reason(name))).toEqual(['oldFile', 'oldFile']);
  expect(['a.txt', 'pdf', '', null].map((name) => reason(name))).toEqual(['fileType', 'fileType', 'fileType', 'fileType']);
  expect(reason('a.pptx', false)).toBe('noFile');
  expect(typeNames('lecture', 'en')).toBe('PDF, Word, or PowerPoint');
});

it('an uploaded file: PDF and Word only, as in the gateway', () => {
  expect(['a.pdf', 'a.docx', 'a.pptx', 'a.ppt', 'a.doc'].map((name) => refusedType('file', name))).toEqual([undefined, undefined, 'fileType', 'fileType', 'oldFile']);
  expect(ACCEPT).toBe('.pdf,.docx');
  expect(typeNames('file', 'ar')).toBe('PDF أو Word');
});
