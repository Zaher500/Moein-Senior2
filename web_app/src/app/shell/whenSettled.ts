const LONGEST_WAIT_MS = 5000;

/** Calls `run` once the page has its fonts, has been painted and asks for nothing more (`busy`), at an idle moment. Returns the cancel. */
export function whenSettled(busy: () => boolean, run: () => void): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const until = Date.now() + LONGEST_WAIT_MS;
  const look = () => {
    if (cancelled) return;
    if (busy() && Date.now() < until) timer = setTimeout(look, 200);
    else if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => !cancelled && run(), { timeout: 2000 });
    else run();
  };
  // Two frames: then what is there has been drawn once.
  void (document as { fonts?: FontFaceSet }).fonts?.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(look)));
  if (!(document as { fonts?: FontFaceSet }).fonts) timer = setTimeout(look, 0);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
