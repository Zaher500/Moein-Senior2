import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadName, fileExtension, fileKind, mediaPath, saveBlob } from './lectureFiles';

const STUDENT = '20000000-0000-4000-8000-000000000001';
const COURSE = '10000000-0000-4000-8000-000000000002';
const MEDIA = `/api/media/${STUDENT}/${COURSE}/30000000-0000-4000-8000-000000000003.pdf/`;

describe('mediaPath', () => {
  it('keeps only the /api/media/... path of the absolute URL in the lectures list', () => {
    expect(mediaPath(`https://abc.ngrok-free.app${MEDIA}`)).toBe(MEDIA);
    expect(mediaPath(`http://127.0.0.1:8002${MEDIA}?x=1#y`)).toBe(MEDIA);
    expect(mediaPath(MEDIA)).toBe(MEDIA);
  });

  it('refuses anything else', () => {
    expect(mediaPath(null)).toBeNull();
    expect(mediaPath('')).toBeNull();
    expect(mediaPath('https://evil.example/api/courses/')).toBeNull();
    expect(mediaPath(`https://x.app/api/lectures/${COURSE}/file/`)).toBeNull();
    expect(mediaPath(`https://x.app/api/media/${STUDENT}/${COURSE}/a/b.pdf/`)).toBeNull();
    expect(mediaPath(`https://x.app/api/media/${STUDENT}/../${COURSE}/a.pdf/`)).toBeNull();
  });
});

describe('fileKind / fileExtension', () => {
  it('comes from the stored name', () => {
    expect(fileKind('uuid.pdf')).toBe('pdf');
    expect(fileKind('uuid.DOCX')).toBe('docx');
    expect(fileKind('uuid.pptx')).toBe('pptx');
    expect(fileKind('uuid.txt')).toBe('other');
    expect(fileKind(null)).toBe('other');
    expect(fileExtension('uuid.PDF')).toBe('pdf');
    expect(fileExtension('noext')).toBe('');
  });
});

describe('downloadName', () => {
  it('is the lecture name made safe, plus the real extension', () => {
    expect(downloadName('Week 3: Joins / Indexes?', 'pdf')).toBe('Week 3 Joins Indexes.pdf');
    expect(downloadName('  المحاضرة الثالثة: الفهارس  ', 'docx')).toBe('المحاضرة الثالثة الفهارس.docx');
    expect(downloadName('a<b>c|d"e*f\\g', 'pptx')).toBe('a b c d e f g.pptx');
  });

  it('removes control and bidi characters that could disguise the extension', () => {
    expect(downloadName('evil\u202Efdp.exe', 'pdf')).toBe('evilfdp.exe.pdf');
    expect(downloadName('line\nbreak\ttab', 'pdf')).toBe('line break tab.pdf');
  });

  it('drops leading and trailing dots, avoids reserved names and empty names', () => {
    expect(downloadName('..hidden..', 'pdf')).toBe('hidden.pdf');
    expect(downloadName('CON', 'pdf')).toBe('CON_.pdf');
    expect(downloadName(' / ? ', 'pdf')).toBe('lecture.pdf');
    expect(downloadName('', 'docx', 'summary')).toBe('summary.docx');
  });

  it('shortens long names to 100 characters without splitting a character', () => {
    const name = downloadName('😀'.repeat(150), 'pdf');
    expect(Array.from(name.replace(/\.pdf$/, ''))).toHaveLength(100);
    expect(name.endsWith('😀.pdf')).toBe(true);
  });
});

describe('saveBlob', () => {
  afterEach(() => vi.useRealTimers());

  it('downloads through a temporary link and revokes the object URL later, or at once on cleanup', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:test/1');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: Array<{ href: string; download: string }> = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });

    const cleanup = saveBlob(new Blob(['x']), 'Week 3.pdf');
    expect(clicked).toEqual([{ href: 'blob:test/1', download: 'Week 3.pdf' }]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(revoke).toHaveBeenCalledWith('blob:test/1');

    saveBlob(new Blob(['y']), 'b.pdf')();
    expect(revoke).toHaveBeenCalledTimes(2);
    cleanup(); // already revoked: no second call
    expect(revoke).toHaveBeenCalledTimes(2);
    click.mockRestore();
  });
});
