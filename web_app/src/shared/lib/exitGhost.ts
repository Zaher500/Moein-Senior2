import { canAnimate, EASE_EXIT, MOTION_EXIT_MS } from './motion';

// Exit animations without waiting: the real element is removed at once (focus, state, screen
// readers and tests see it gone), and a still copy of it fades out on top for 150 ms. The copy is
// hidden from assistive technology, takes no input and has no ids, so it never delays a click.

/**
 * Puts a still copy of `node` at `rect` (where the node was on screen). Returns it, or null when
 * nothing should animate (reduced motion, no Web Animations, element not laid out).
 */
export function createExitGhost(node: HTMLElement | null, rect: DOMRect | null): HTMLElement | null {
  if (!node || !rect || rect.width === 0 || rect.height === 0 || !canAnimate(node)) return null;

  const ghost = document.createElement('div');
  ghost.className = node.className;
  ghost.style.cssText = node.style.cssText;
  for (const child of Array.from(node.childNodes)) ghost.append(child.cloneNode(true));
  freezeCopy(node, ghost);

  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  Object.assign(ghost.style, {
    position: 'fixed',
    top: `${rect.top}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    maxWidth: 'none',
    maxHeight: 'none',
    pointerEvents: 'none',
    zIndex: '60',
  });
  document.body.append(ghost);
  return ghost;
}

/** Animates a ghost (or a part of it) and removes the ghost when done. */
export function animateGhostOut(ghost: HTMLElement, target: HTMLElement, keyframes: Keyframe[], durationMs = MOTION_EXIT_MS) {
  const animation = target.animate(keyframes, { duration: durationMs, easing: EASE_EXIT, fill: 'forwards' });
  const remove = () => ghost.remove();
  animation.finished.then(remove, remove);
  // Safety net: a background tab may never finish the animation.
  window.setTimeout(remove, durationMs + 500);
}

/** Copy of `node` fading out with a small drop: toasts, dialogs. */
export function playExitGhost(node: HTMLElement | null, rect: DOMRect | null, keyframes?: Keyframe[]) {
  const ghost = createExitGhost(node, rect);
  if (!ghost) return;
  animateGhostOut(ghost, ghost, keyframes ?? [{ opacity: 1 }, { opacity: 0, transform: 'translateY(0.5rem) scale(0.98)' }]);
}

/** A fading copy of the dark scrim behind a modal (a native ::backdrop cannot be copied). */
export function playScrimExit() {
  if (!canAnimate(document.body)) return;
  const scrim = document.createElement('div');
  scrim.className = 'fixed inset-0 bg-scrim';
  scrim.setAttribute('aria-hidden', 'true');
  scrim.dataset.scrim = ''; // the page's scrollbar waits for it: the browser draws that one over any scrim
  Object.assign(scrim.style, { pointerEvents: 'none', zIndex: '59' });
  document.body.append(scrim);
  animateGhostOut(scrim, scrim, [{ opacity: 1 }, { opacity: 0 }]);
}

/**
 * The copy must look like the element did at that moment: running CSS animations are frozen at
 * their current frame, form fields keep what was typed, canvases keep their drawing, and ids
 * are removed (the real element is still in the page for a moment).
 */
function freezeCopy(node: HTMLElement, ghost: HTMLElement) {
  const originals = [node, ...Array.from(node.querySelectorAll<HTMLElement>('*'))];
  const copies = [ghost, ...Array.from(ghost.querySelectorAll<HTMLElement>('*'))];
  originals.forEach((original, i) => {
    const copy = copies[i];
    if (!copy) return;
    if (i > 0) copy.removeAttribute('id');
    copy.removeAttribute('aria-live');
    copy.style.animation = 'none'; // finished ones too: the copy would play them again
    if (typeof original.getAnimations === 'function' && original.getAnimations().length > 0) {
      const style = getComputedStyle(original);
      copy.style.transform = style.transform;
      copy.style.opacity = style.opacity;
    }
    if (original instanceof HTMLInputElement && copy instanceof HTMLInputElement) {
      // A file input's value cannot be set (the browser throws); its label shows the file anyway.
      if (original.type !== 'file') copy.value = original.value;
      copy.checked = original.checked;
    } else if (original instanceof HTMLTextAreaElement && copy instanceof HTMLTextAreaElement) {
      copy.value = original.value;
    } else if (original instanceof HTMLCanvasElement && copy instanceof HTMLCanvasElement) {
      try {
        copy.getContext('2d')?.drawImage(original, 0, 0);
      } catch {
        // A canvas that cannot be read: the copy stays blank for 150 ms.
      }
    }
  });
}
