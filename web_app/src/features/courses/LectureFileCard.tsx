import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { Spinner } from '../../shared/ui/Spinner';
import { fetchLectureFile, type CourseLecture } from './api';
import { downloadName, fileExtension, fileKind, mediaPath, PREVIEW_MAX_BYTES, saveBlob, type FileKind } from './lectureFiles';
import { PdfPageCanvas, PdfViewer } from './PdfViewer';
import { usePdfDocument } from './usePdfDocument';

const KIND_ICON: Record<FileKind, IconName> = { pdf: 'pictureAsPdf', docx: 'description', pptx: 'slideshow', other: 'description' };
const THUMBNAIL_WIDTH = 120;

/**
 * The lecture's file: "Download original" for every type. PDFs also get a first-page thumbnail
 * (files up to PREVIEW_MAX_BYTES, fetched automatically) and an inline viewer behind "Open".
 * Word and PowerPoint files show their icon only and are fetched only when downloaded.
 */
export function LectureFileCard({ lecture }: { lecture: CourseLecture }) {
  const { t } = useTranslation();
  const path = mediaPath(lecture.file_url);
  const missing = !lecture.has_file || !lecture.file_exists || !path;

  return (
    <section aria-labelledby="lecture-file-title" className="flex flex-col gap-4 rounded-md border border-outline-variant bg-surface p-6">
      <h3 id="lecture-file-title" className="font-headline text-headline-sm text-on-surface">
        {t('lecture.file.title')}
      </h3>
      {missing ? (
        <div className="flex items-start gap-4">
          <FileIcon name="description" />
          <div>
            <p className="text-body-lg font-medium text-on-surface">{t('lecture.file.missing.title')}</p>
            <p className="mt-1 text-body-md text-on-surface-variant">{t('lecture.file.missing.body')}</p>
          </div>
        </div>
      ) : (
        <FileContent lecture={lecture} path={path} />
      )}
    </section>
  );
}

function FileContent({ lecture, path }: { lecture: CourseLecture; path: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const kind = fileKind(lecture.filename);
  const name = lecture.lecture_name;
  const pdf = usePdfDocument(kind === 'pdf' ? path : null, { auto: kind === 'pdf' });
  const [viewerOpen, setViewerOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const download = useDownload(path, downloadName(name, fileExtension(lecture.filename)), pdf.blob);
  const state = pdf.state;

  const open = () => {
    setViewerOpen(true);
    // A big file was not downloaded for the thumbnail: download it now, without the limit.
    if (state.kind === 'tooLarge' || state.kind === 'idle') void pdf.load();
  };
  const closeViewer = () => {
    setViewerOpen(false);
    requestAnimationFrame(() => openButton.current?.focus());
  };

  const canOpen = kind === 'pdf' && (state.kind === 'ready' || state.kind === 'tooLarge');
  const showThumbnail = state.kind === 'ready';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex w-[120px] shrink-0 justify-center">
          {showThumbnail ? (
            <PdfPageCanvas
              doc={state.doc}
              pageNumber={1}
              width={THUMBNAIL_WIDTH}
              label={t('lecture.file.thumbnail', { name })}
              className="rounded-sm border border-outline-variant bg-white"
            />
          ) : kind === 'pdf' && state.kind === 'loading' && !viewerOpen ? (
            <div className="flex h-[155px] w-[120px] items-center justify-center rounded-sm border border-outline-variant bg-surface-container-low text-on-surface-variant">
              <Spinner />
              <span className="sr-only">{t('lecture.file.preparing')}</span>
            </div>
          ) : (
            <FileIcon name={KIND_ICON[kind]} />
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <p className="text-body-lg font-medium text-on-surface">{t(`lecture.file.type.${kind}`)}</p>
          {kind === 'pdf' && state.kind === 'tooLarge' && <p className="text-body-md text-on-surface-variant">{t('lecture.file.tooLarge')}</p>}
          {kind === 'pdf' && state.kind === 'unreadable' && <p className="text-body-md text-on-surface-variant">{t('lecture.file.unreadable')}</p>}
          {(kind === 'docx' || kind === 'pptx' || kind === 'other') && (
            <p className="text-body-md text-on-surface-variant">{t('lecture.file.noPreview')}</p>
          )}
          {kind === 'pdf' && state.kind === 'failed' && (
            <Banner
              tone="error"
              action={
                <Button variant="secondary" size="sm" icon="refresh" onClick={() => void pdf.load(viewerOpen ? undefined : PREVIEW_MAX_BYTES)}>
                  {t('common.retry')}
                </Button>
              }
            >
              {t('lecture.file.previewFailed', { reason: errorText(describeError(state.error)) })}
            </Banner>
          )}

          <div className="-ms-3 flex flex-wrap gap-1">
            {canOpen && !viewerOpen && (
              <Button ref={openButton} variant="ghost" size="sm" icon="openInFull" onClick={open}>
                {t('lecture.file.open')}
              </Button>
            )}
            <Button variant="ghost" size="sm" icon="download" loading={download.pending} onClick={download.start}>
              {download.pending ? t('lecture.file.downloading') : t('lecture.file.download')}
            </Button>
          </div>
          {download.error !== null && (
            <Banner tone="error">{t('lecture.file.downloadFailed', { reason: errorText(describeError(download.error)) })}</Banner>
          )}
        </div>
      </div>

      {viewerOpen &&
        (state.kind === 'ready' ? (
          <PdfViewer doc={state.doc} name={name} onClose={closeViewer} />
        ) : state.kind === 'loading' ? (
          <div role="status" className="flex items-center gap-2 text-body-md text-on-surface-variant">
            <Spinner />
            {t('lecture.viewer.loading')}
          </div>
        ) : null)}
    </div>
  );
}

function FileIcon({ name }: { name: IconName }) {
  return (
    <span className="flex size-16 shrink-0 items-center justify-center rounded-md bg-surface-container text-on-surface-variant">
      <Icon name={name} size={36} />
    </span>
  );
}

/**
 * "Download original": the same file and format, saved as "<lecture name>.<ext>". Reuses the PDF
 * already downloaded for the thumbnail. Aborted, and its object URL revoked, on unmount.
 */
function useDownload(path: string, fileName: string, cached: { current: Blob | null }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const controller = useRef<AbortController | null>(null);
  const revokers = useRef(new Set<() => void>());

  useEffect(() => {
    const pendingRevokes = revokers.current;
    return () => {
      controller.current?.abort();
      pendingRevokes.forEach((revoke) => revoke());
    };
  }, []);

  const start = async () => {
    if (pending) return;
    setError(null);
    let blob = cached.current;
    if (!blob) {
      const current = new AbortController();
      controller.current = current;
      setPending(true);
      try {
        blob = await fetchLectureFile(path, { signal: current.signal });
      } catch (caught) {
        if (!current.signal.aborted) setError(caught);
        return;
      } finally {
        if (!current.signal.aborted) setPending(false);
      }
    }
    const revoke = saveBlob(blob, fileName);
    revokers.current.add(revoke);
  };

  return { pending, error, start: () => void start() };
}
