import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { cn } from '../../shared/lib/cn';
import { prefersReducedMotion } from '../../shared/lib/motion';
import { Spinner } from '../../shared/ui/Spinner';
import { fetchLectureFile, type CourseLecture } from './api';
import { downloadName, fileExtension, fileKind, mediaPath, PREVIEW_MAX_BYTES, saveBlob, type FileKind } from './lectureFiles';
import type { PdfDocument } from './pdfDocument';
import { PdfPageCanvas, PdfViewer } from './PdfViewer';
import { usePdfDocument } from './usePdfDocument';
import { useStartWhenSettled } from './useStartWhenSettled';
import { useWideLayout } from './useWideLayout';

const KIND_ICON: Record<FileKind, IconName> = { pdf: 'pictureAsPdf', docx: 'description', pptx: 'slideshow', other: 'description' };
// The thumbnail box is reserved from the first paint (an A4 page at 120 px wide), so nothing
// below it moves when the page arrives; any page shape is fitted inside it. On phones the box is
// 80 × 114 and the canvas (drawn at 120) is scaled into it, so the card stays short above the summary.
// From 1200 px the card is in the side column: the page is drawn at 240 × 340, actions below it.
const THUMBNAIL = { width: 120, height: 170 };
const WIDE_THUMBNAIL = { width: 240, height: 340 };

/**
 * The lecture's file: "Download original" for every type. PDFs also get a first-page thumbnail
 * and an inline viewer behind "Open". Word and PowerPoint files show their icon only and are
 * fetched only when downloaded.
 *
 * The thumbnail is optional: its download (files up to PREVIEW_MAX_BYTES) and pdf.js start only
 * after the summary has rendered (or there is none, or SUMMARY_WAIT_MS passed: `thumbnailAllowed`),
 * the page's fonts have loaded, the page has painted, the browser is idle and the card is near
 * the viewport (useStartWhenSettled), so they never compete with the lecture's title and summary.
 * "Open" and "Download original" do not wait.
 *
 * `viewerSlot`: where "Open" shows the viewer (the lecture page puts it above both columns, full
 * width); without it the viewer opens inside the card.
 */
export function LectureFileCard({
  lecture,
  thumbnailAllowed = true,
  viewerSlot,
  className,
}: {
  lecture: CourseLecture;
  thumbnailAllowed?: boolean;
  viewerSlot?: HTMLElement | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const path = mediaPath(lecture.file_url);
  const missing = !lecture.has_file || !lecture.file_exists || !path;

  return (
    <section aria-labelledby="lecture-file-title" className={cn('flex flex-col gap-4 rounded-md border border-outline-variant bg-surface p-6', className)}>
      <h3 id="lecture-file-title" className="font-headline text-headline-sm text-on-surface">
        {t('lecture.file.title')}
      </h3>
      {missing ? (
        <div className="flex items-start gap-4 max-[22.5rem]:gap-3">
          <FileIcon name="description" />
          <div>
            <p className="text-body-lg font-medium text-on-surface">{t('lecture.file.missing.title')}</p>
            <p className="mt-1 text-body-md text-on-surface-variant">{t('lecture.file.missing.body')}</p>
          </div>
        </div>
      ) : (
        <FileContent lecture={lecture} path={path} thumbnailAllowed={thumbnailAllowed} viewerSlot={viewerSlot ?? null} />
      )}
    </section>
  );
}

function FileContent({ lecture, path, thumbnailAllowed, viewerSlot }: { lecture: CourseLecture; path: string; thumbnailAllowed: boolean; viewerSlot: HTMLElement | null }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const kind = fileKind(lecture.filename);
  const name = lecture.lecture_name;
  const pdf = usePdfDocument(kind === 'pdf' ? path : null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  // Where the page was when "Open" was pressed: closing the viewer goes back there.
  const returnTo = useRef(0);
  const box = useWideLayout() ? WIDE_THUMBNAIL : THUMBNAIL;
  const download = useDownload(path, downloadName(name, fileExtension(lecture.filename)), pdf.blob);
  const state = pdf.state;
  // How the thumbnail's first draw went, for the document it was drawn from (a reload after "Retry"
  // starts again from "drawing"). Until "drawn" the canvas stays hidden and the spinner holds the box.
  const [thumbnail, setThumbnail] = useState<{ doc: PdfDocument; status: 'drawn' | 'failed' } | null>(null);
  const thumbnailStatus = state.kind === 'ready' && thumbnail?.doc === state.doc ? thumbnail.status : 'drawing';

  // The thumbnail, once the summary has settled (thumbnailAllowed, from the page) and then the page
  // (see above). Skipped if "Open" or "Download original" already started it.
  useStartWhenSettled(card, thumbnailAllowed && kind === 'pdf' && state.kind === 'idle', () => {
    if (pdf.state.kind === 'idle') pdf.load(PREVIEW_MAX_BYTES);
  });

  const open = () => {
    returnTo.current = window.scrollY;
    setViewerOpen(true);
    // Not loaded yet, still loading the size-limited thumbnail, or too big for it: (re)start now,
    // without the limit.
    if (state.kind !== 'ready') pdf.load();
  };
  const closeViewer = () => {
    setViewerOpen(false);
    requestAnimationFrame(() => {
      if (viewerSlot) window.scrollTo({ top: returnTo.current });
      openButton.current?.focus({ preventScroll: viewerSlot !== null });
    });
  };

  // Opened in the slot above the columns (maybe far above a sticky card): bring it into view.
  useEffect(() => {
    if (viewerOpen && viewerSlot) viewerSlot.scrollIntoView?.({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [viewerOpen, viewerSlot]);

  const canOpen = kind === 'pdf' && state.kind !== 'unreadable' && state.kind !== 'failed';
  const viewer =
    state.kind === 'ready' ? (
      <PdfViewer doc={state.doc} name={name} onClose={closeViewer} />
    ) : state.kind === 'loading' ? (
      <div role="status" className="flex items-center gap-2 rounded-md border border-outline-variant bg-surface p-4 text-body-md text-on-surface-variant">
        <Spinner />
        {t('lecture.viewer.loading')}
      </div>
    ) : null;

  return (
    <div ref={card} className="flex flex-col gap-4">
      {/* Thumbnail beside the text (stacked, it pushed the summary down on phones); in the side
          column from 1200 px, thumbnail on top and actions below. */}
      <div className="flex items-start gap-4 max-[22.5rem]:gap-3 wide:flex-col wide:items-stretch">
        {kind === 'pdf' ? (
          <div className="flex h-[170px] w-[120px] shrink-0 items-center justify-center max-sm:h-[114px] max-sm:w-20 wide:h-[340px] wide:w-[240px]">
            {state.kind === 'ready' && thumbnailStatus !== 'failed' ? (
              <>
                <PdfPageCanvas
                  doc={state.doc}
                  pageNumber={1}
                  width={box.width}
                  maxHeight={box.height}
                  label={t('lecture.file.thumbnail', { name })}
                  className="rounded-sm border border-outline-variant bg-white max-sm:!h-auto max-sm:!max-h-full max-sm:!w-auto max-sm:!max-w-full"
                  hidden={thumbnailStatus !== 'drawn'}
                  onDrawn={() => setThumbnail({ doc: state.doc, status: 'drawn' })}
                  onFailed={() => setThumbnail({ doc: state.doc, status: 'failed' })}
                />
                {thumbnailStatus === 'drawing' && <ThumbnailPlaceholder label={t('lecture.file.preparing')} />}
              </>
            ) : state.kind === 'idle' || state.kind === 'loading' ? (
              <ThumbnailPlaceholder label={t('lecture.file.preparing')} />
            ) : (
              // No thumbnail (too large, unreadable, failed): the icon in the same framed page as the
              // placeholder, so the reserved box is not an empty area and nothing moves.
              <div className="flex size-full items-center justify-center rounded-sm border border-outline-variant bg-surface-container-low">
                <FileIcon name={KIND_ICON.pdf} />
              </div>
            )}
          </div>
        ) : (
          <div className="flex w-[120px] shrink-0 justify-center max-sm:w-20 wide:w-auto wide:justify-start">
            <FileIcon name={KIND_ICON[kind]} />
          </div>
        )}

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

          {/* One line each: at 320 px "Download original" just fits beside the 80 px thumbnail. */}
          <div className="-ms-3 flex flex-wrap gap-x-1 whitespace-nowrap">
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

      {viewerOpen && (viewerSlot ? createPortal(viewer, viewerSlot) : viewer)}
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
        // The thumbnail and the viewer reuse it instead of downloading the file again.
        cached.current ??= blob;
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

/** Holds the reserved thumbnail box while the PDF loads and its first page is drawn. */
function ThumbnailPlaceholder({ label }: { label: string }) {
  return (
    <div className="flex size-full items-center justify-center rounded-sm border border-outline-variant bg-surface-container-low text-on-surface-variant">
      <Spinner />
      <span className="sr-only">{label}</span>
    </div>
  );
}
