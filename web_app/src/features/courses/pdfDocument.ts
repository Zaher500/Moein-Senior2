import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// pdf.js, loaded only on a lecture page whose file is a PDF (import()ed by usePdfDocument).
// Its worker is a separate file; character maps, standard fonts, colour profiles and image
// decoders (wasm) are served by us from /pdfjs/ (copied by the pdfjsAssets plugin in
// vite.config.ts) and pdf.js fetches each only if a document needs it.

GlobalWorkerOptions.workerSrc = workerUrl;

const assets = `${import.meta.env.BASE_URL}pdfjs/`;

export interface FitBox {
  width: number;
  height?: number;
}

export interface PdfDocument {
  numPages: number;
  /**
   * Draws a page into `canvas` as large as fits in `box` (CSS pixels; no height = fit to width),
   * sharp on high-DPI screens. `cancel()` stops a render that is no longer wanted.
   */
  renderPage(pageNumber: number, canvas: HTMLCanvasElement, box: FitBox): { promise: Promise<void>; cancel: () => void };
}

export interface OpenedPdf {
  promise: Promise<PdfDocument>;
  /** Stops loading, or frees the document and its worker. Safe to call more than once. */
  destroy: () => Promise<void>;
}

/** Opens a PDF from its bytes. A damaged or password-protected file rejects `promise`. */
export function openPdf(data: Uint8Array): OpenedPdf {
  const task = getDocument({
    data,
    cMapUrl: `${assets}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
    iccUrl: `${assets}iccs/`,
    // Draw the pages only: no XFA forms (PDF JavaScript is never run by the display layer).
    enableXfa: false,
  });
  return {
    promise: task.promise.then(wrap),
    destroy: () => task.destroy(),
  };
}

function wrap(doc: PDFDocumentProxy): PdfDocument {
  return {
    numPages: doc.numPages,
    renderPage(pageNumber, canvas, box) {
      let task: RenderTask | null = null;
      let cancelled = false;
      const promise = (async () => {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const ratio = window.devicePixelRatio || 1;
        const natural = page.getViewport({ scale: 1 });
        const scale = Math.min(box.width / natural.width, box.height ? box.height / natural.height : Infinity);
        const viewport = page.getViewport({ scale: scale * ratio });
        // Also when the caller passes a canvas of its own: pdf.js expects an LTR canvas (see PdfPageCanvas).
        canvas.dir = 'ltr';
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
        canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
        task = page.render({ canvas, viewport });
        await task.promise;
      })();
      return {
        promise,
        cancel: () => {
          cancelled = true;
          task?.cancel();
        },
      };
    },
  };
}

/** pdf.js's error when a render was cancelled on purpose: not a failure. */
export function isRenderCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'RenderingCancelledException';
}
