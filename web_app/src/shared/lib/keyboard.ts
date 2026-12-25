/**
 * The on-screen keyboard. Chrome and Firefox shrink the page for it (interactive-widget in index.html);
 * Safari only covers the page's lower part: what it covers goes to --keyboard, for the message box and
 * the toasts to stay above it. Zoomed in with two fingers, the smaller view is not a keyboard.
 */
export function followKeyboard(): () => void {
  const view = window.visualViewport;
  if (!view) return () => {};
  let covered = 0;
  const measure = () => {
    const now = view.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop));
    if (now === covered) return;
    covered = now;
    document.documentElement.style.setProperty('--keyboard', `${now}px`);
  };
  measure();
  view.addEventListener('resize', measure);
  view.addEventListener('scroll', measure);
  return () => {
    view.removeEventListener('resize', measure);
    view.removeEventListener('scroll', measure);
    document.documentElement.style.removeProperty('--keyboard');
  };
}
