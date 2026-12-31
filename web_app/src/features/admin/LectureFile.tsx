import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Spinner } from '../../shared/ui/Spinner';
import { downloadName, PdfViewer, saveBlob } from '../courses/coursesChunk';
import type { OpenedPdf, PdfDocument } from '../courses/pdfDocument';
import { extensionOf, getLectureFile, type AdminLecture } from './courseApi';
import { useProblemText } from './parts';

type State = { kind: 'loading' } | { kind: 'ready'; doc: PdfDocument } | { kind: 'other'; file: Blob } | { kind: 'failed'; error: unknown };

/** The opened file: a PDF is shown, any other type can be saved. What it is, is known only once it is here. Key it by lecture. */
export function LectureFile({ lecture, onClose }: { lecture: AdminLecture; onClose: () => void }) {
  const { t } = useTranslation();
  const problem = useProblemText();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const { course_id: courseId, lecture_id: id, lecture_name: name } = lecture;

  // In braces: Chrome returns a promise here, and React would take it for the effect's cleanup.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [state.kind]);
  useEffect(() => {
    const stop = new AbortController();
    let pdf: OpenedPdf | undefined;
    const load = async (): Promise<State> => {
      let file: Blob;
      try {
        file = await getLectureFile(courseId, id, { signal: stop.signal });
      } catch (error) {
        return { kind: 'failed', error };
      }
      if (extensionOf(file) !== 'pdf') return { kind: 'other', file };
      try {
        const [{ openPdf }, bytes] = await Promise.all([import('../courses/pdfDocument'), file.arrayBuffer()]);
        stop.signal.throwIfAborted();
        pdf = openPdf(new Uint8Array(bytes));
        return { kind: 'ready', doc: await pdf.promise };
      } catch {
        return { kind: 'other', file }; // damaged, or with a password
      }
    };
    void load().then((next) => !stop.signal.aborted && setState(next));
    return () => {
      stop.abort();
      void pdf?.destroy();
    };
  }, [courseId, id, attempt]);

  const closeButton = (
    <Button variant="secondary" size="sm" onClick={onClose}>
      {t('common.close')}
    </Button>
  );
  return (
    <div ref={box} className="scroll-mt-24 border-b border-outline-variant p-4 sm:px-6">
      {state.kind === 'loading' && (
        <div role="status" className="flex items-center gap-2 text-body-md text-on-surface-variant">
          <Spinner />
          {t('lecture.viewer.loading')}
        </div>
      )}
      {state.kind === 'ready' && <PdfViewer doc={state.doc} name={name} onClose={onClose} />}
      {state.kind === 'other' && (
        <Banner tone="info">
          <p>{t(extensionOf(state.file) === 'pdf' ? 'lecture.file.unreadable' : 'lecture.file.noPreview')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" icon="download" onClick={() => saveBlob(state.file, downloadName(name, extensionOf(state.file)))}>
              {t('lecture.file.download')}
            </Button>
            {closeButton}
          </div>
        </Banner>
      )}
      {state.kind === 'failed' && (
        <Banner tone="error">
          <p>{problem(state.error)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon="refresh"
              onClick={() => {
                setState({ kind: 'loading' });
                setAttempt(attempt + 1);
              }}
            >
              {t('common.retry')}
            </Button>
            {closeButton}
          </div>
        </Banner>
      )}
    </div>
  );
}
