import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../shared/ui/Button';
import type { PdfDocument } from './pdfDocument';

interface PdfPageCanvasProps {
  doc: PdfDocument;
  pageNumber: number;
  /** CSS pixels. */
  width: number;
  /** CSS pixels; when set, the whole page fits inside width × maxHeight. */
  maxHeight?: number;
  label: string;
  className?: string;
  /**
   * Keeps the canvas out of the layout (`hidden`). The thumbnail uses it until the first draw: a
   * canvas starts at the browser's default 300 × 150 and only gets its real size from pdf.js, so a
   * visible one would jump inside its box (a layout shift).
   */
  hidden?: boolean;
  /** The page has been drawn (not called for a render that was cancelled). */
  onDrawn?: () => void;
  /** The page could not be drawn (not called for a render that was cancelled). */
  onFailed?: () => void;
}

/** One page drawn by pdf.js. A new page or width cancels the render in progress. */
export function PdfPageCanvas({ doc, pageNumber, width, maxHeight, label, className, hidden, onDrawn, onFailed }: PdfPageCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useEffectEvent(() => onDrawn?.());
  const failed = useEffectEvent(() => onFailed?.());

  useEffect(() => {
    if (!canvas.current || width <= 0) return;
    let current = true;
    const render = doc.renderPage(pageNumber, canvas.current, { width, height: maxHeight });
    // A cancelled render rejects too: only the render still in use reports back.
    render.promise.then(
      () => current && drawn(),
      () => current && failed(),
    );
    return () => {
      current = false;
      render.cancel();
    };
  }, [doc, pageNumber, width, maxHeight]);

  // pdf.js places glyphs with fillText, which follows the canvas's CSS direction: an inherited
  // `rtl` (Arabic UI) shifts every text run. The canvas is always LTR; the controls around it are not.
  return <canvas ref={canvas} dir="ltr" role="img" aria-label={label} className={className} hidden={hidden} />;
}

// Desktop = the app's sidebar breakpoint. Phones and tablets always fit the page to the width.
const DESKTOP_QUERY = '(min-width: 1024px)';
/** On desktop, "Fit page" keeps the whole page inside this share of the window height. */
const FIT_PAGE_SHARE = 0.85;

function subscribeDesktop(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia(DESKTOP_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
const isDesktop = () => typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP_QUERY).matches;

const EDGE = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60';

interface PdfViewerProps {
  doc: PdfDocument;
  name: string;
  onClose: () => void;
}

/**
 * Inline viewer: one page at a time. On desktop the whole page fits inside about 85% of the window
 * height ("Fit page"), with a toggle to "Fit width"; on smaller screens it always fits the width.
 * Previous / next buttons,
 * "Page X of N", and keys on the focused viewer: arrows (in reading direction), Page Up / Page
 * Down, Home / End. Gets focus when it opens; Close returns it to the caller.
 */
export function PdfViewer({ doc, name, onClose }: PdfViewerProps) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState({ width: 0, windowHeight: 0 });
  const [fitWidth, setFitWidth] = useState(false);
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop);
  const fitPage = desktop && !fitWidth;
  const region = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const total = doc.numPages;
  const rtl = i18n.dir() === 'rtl';

  // No scroll from the focus: the page brings the viewer into view itself (smoothly, at its top).
  useEffect(() => {
    region.current?.focus({ preventScroll: true });
  }, []);

  // Follow the frame's width and the window's height (resize, sidebar, rotation).
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setSize({ width: Math.floor(element.clientWidth), windowHeight: window.innerHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const go = (next: number) => setPage(Math.min(total, Math.max(1, next)));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    const target: Record<string, number> = { [forward]: page + 1, [back]: page - 1, PageDown: page + 1, PageUp: page - 1, Home: 1, End: total };
    if (!(event.key in target) || event.target !== event.currentTarget) return;
    event.preventDefault();
    go(target[event.key]);
  };

  return (
    <div
      ref={region}
      role="region"
      aria-label={t('lecture.viewer.label', { name })}
      aria-describedby="pdf-viewer-keys"
      aria-keyshortcuts="ArrowLeft ArrowRight PageUp PageDown Home End"
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 rounded-md border border-outline-variant bg-surface-container-low p-3"
    >
      <p id="pdf-viewer-keys" className="sr-only">
        {t('lecture.viewer.keys')}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {/* aria-disabled, not disabled: the button keeps focus on the first and last page. */}
          <Button variant="ghost" size="sm" icon="chevronLeft" onClick={() => go(page - 1)} aria-disabled={page <= 1} className={EDGE} aria-label={t('lecture.viewer.previous')} />
          <p className="min-w-24 text-center text-label-md text-on-surface tabular-nums" aria-live="polite">
            {t('lecture.viewer.page', { page, total })}
          </p>
          <Button variant="ghost" size="sm" icon="chevronRight" onClick={() => go(page + 1)} aria-disabled={page >= total} className={EDGE} aria-label={t('lecture.viewer.next')} />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {desktop && (
            <Button variant="ghost" size="sm" onClick={() => setFitWidth((v) => !v)}>
              {t(fitWidth ? 'lecture.viewer.fitPage' : 'lecture.viewer.fitWidth')}
            </Button>
          )}
          <Button variant="ghost" size="sm" icon="close" onClick={onClose}>
            {t('lecture.viewer.close')}
          </Button>
        </div>
      </div>
      <div ref={frame} className="flex w-full justify-center overflow-hidden rounded-sm">
        <PdfPageCanvas
          doc={doc}
          pageNumber={page}
          width={size.width}
          maxHeight={fitPage ? Math.floor(size.windowHeight * FIT_PAGE_SHARE) : undefined}
          label={t('lecture.viewer.pageImage', { page, total, name })}
          className="block bg-white shadow-sm"
        />
      </div>
    </div>
  );
}
