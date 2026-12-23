import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from '../../shared/api/errors';
import { fetchLectureFile } from './api';
import { PREVIEW_MAX_BYTES } from './lectureFiles';
import type { OpenedPdf, PdfDocument } from './pdfDocument';

export type PdfState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; doc: PdfDocument }
  /** Bigger than PREVIEW_MAX_BYTES: nothing downloaded until the student asks for it. */
  | { kind: 'tooLarge' }
  /** pdf.js could not open it: damaged or password-protected. */
  | { kind: 'unreadable' }
  /** The download failed (network, timeout, 5xx …). */
  | { kind: 'failed'; error: unknown };

/**
 * A lecture PDF: downloaded (at most PREVIEW_MAX_BYTES when `auto`), then opened with pdf.js,
 * which is import()ed only here. One document per lecture page, shared by the thumbnail and the
 * viewer; the downloaded Blob is kept for "Download original".
 *
 * On unmount (leaving the page, or switching lectures: the page is keyed by lecture) the download
 * is aborted and the pdf.js document is destroyed.
 */
export function usePdfDocument(path: string | null, { auto }: { auto: boolean }) {
  const [state, setState] = useState<PdfState>(auto && path ? { kind: 'loading' } : { kind: 'idle' });
  const blob = useRef<Blob | null>(null);
  const controller = useRef<AbortController | null>(null);
  const opened = useRef<OpenedPdf | null>(null);

  const release = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    void opened.current?.destroy();
    opened.current = null;
  }, []);

  /** Downloads (unless already here) and opens the file. Null when cancelled on the way. */
  const fetchAndOpen = useCallback(
    async (filePath: string, maxBytes: number | undefined): Promise<PdfState | null> => {
      release();
      const current = new AbortController();
      controller.current = current;

      let file = blob.current;
      if (!file) {
        try {
          file = await fetchLectureFile(filePath, { signal: current.signal, maxBytes });
        } catch (error) {
          if (current.signal.aborted) return null;
          return isApiError(error) && error.code === 'too_large' ? { kind: 'tooLarge' } : { kind: 'failed', error };
        }
        blob.current = file;
      }

      try {
        const [pdf, bytes] = await Promise.all([import('./pdfDocument'), file.arrayBuffer()]);
        if (current.signal.aborted) return null;
        const task = pdf.openPdf(new Uint8Array(bytes));
        opened.current = task;
        const doc = await task.promise;
        return current.signal.aborted ? null : { kind: 'ready', doc };
      } catch {
        // The bytes are here, so the file itself is the problem: damaged or password-protected.
        return current.signal.aborted ? null : { kind: 'unreadable' };
      }
    },
    [release],
  );

  /** "Open" on a big file, or Retry. `maxBytes` undefined = no limit. */
  const load = useCallback(
    (maxBytes?: number) => {
      if (!path) return;
      setState({ kind: 'loading' });
      void fetchAndOpen(path, maxBytes).then((next) => next && setState(next));
    },
    [fetchAndOpen, path],
  );

  // The automatic thumbnail: small files only. Runs once per mounted lecture.
  useEffect(() => {
    if (!auto || !path) return;
    void fetchAndOpen(path, PREVIEW_MAX_BYTES).then((next) => next && setState(next));
    return release;
  }, [auto, fetchAndOpen, path, release]);

  useEffect(() => release, [release]);

  return { state, load, blob };
}
