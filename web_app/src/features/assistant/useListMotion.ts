import { useLayoutEffect, useRef, type RefObject } from 'react';
import { canAnimate, EASE_ENTER, EASE_EXIT, MOTION_ENTER_MS, MOTION_STATE_MS } from '../../shared/lib/motion';

// The conversation list in motion: rows make room for a new one and close the place of a deleted
// one, and the selected background glides between rows. Everything is already at its final place;
// it is only drawn from where it was (transform), so a second change continues from there.

interface Slide {
  animation: Animation;
  from: number;
}
interface Place {
  node: HTMLElement;
  top: number;
  slide?: Slide;
}

/** How far from its place it is drawn now. */
function offsetOf(slide: Slide | undefined) {
  const progress = slide?.animation.effect?.getComputedTiming().progress;
  return slide && typeof progress === 'number' ? slide.from * (1 - progress) : 0;
}

function slideFrom(node: HTMLElement, from: number): Slide | undefined {
  if (Math.abs(from) < 0.5 || !canAnimate(node)) return undefined;
  const animation = node.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER });
  return { animation, from };
}

const fadeIn = (node: HTMLElement, delay: number) =>
  canAnimate(node) && node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_ENTER_MS - delay, delay, easing: EASE_ENTER, fill: 'backwards' });

/** What was removed fades where it was, as a still copy. */
function fadeOutCopy(layer: HTMLElement | null, node: HTMLElement, top: number) {
  if (!layer || !canAnimate(layer)) return;
  const copy = document.createElement('div');
  copy.className = node.className;
  for (const child of node.childNodes) copy.append(child.cloneNode(true));
  for (const child of copy.querySelectorAll('[data-conversation-link]')) child.removeAttribute('data-conversation-link');
  Object.assign(copy.style, { position: 'absolute', insetInline: '0', bottom: 'auto', top: `${top}px`, ...(node.offsetHeight ? { height: `${node.offsetHeight}px` } : {}) });
  layer.append(copy);
  const remove = () => copy.remove();
  copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION_STATE_MS, easing: EASE_EXIT, fill: 'forwards' }).finished.then(remove, remove);
  window.setTimeout(remove, MOTION_STATE_MS + 500);
}

/**
 * `root` (positioned) holds rows and headings marked `data-place="<key>"`; the selected row has a
 * `[data-selected]` background inside. `layer` is an empty, aria-hidden box for the copies.
 * `order` changes when the rows do.
 */
export function useListMotion(root: RefObject<HTMLElement | null>, layer: RefObject<HTMLElement | null>, order: string, selected: string | undefined) {
  const places = useRef(new Map<string, Place>());
  const glide = useRef<{ key: string; slide?: Slide } | null>(null);

  useLayoutEffect(() => {
    const before = places.current;
    const now = new Map<string, Place>();
    const node = root.current;
    // Not loaded yet, or the panel is hidden at this screen size: nothing to compare with next time.
    if (!node || node.getClientRects().length === 0) {
      places.current = now;
      glide.current = null;
      return;
    }

    const wasShown = before.size > 0;
    const old = glide.current;
    const oldPlace = old ? before.get(old.key) : undefined;
    const oldTop = old && oldPlace ? oldPlace.top + offsetOf(oldPlace.slide) + offsetOf(old.slide) : null;

    for (const row of node.querySelectorAll<HTMLElement>('[data-place]')) {
      const key = row.dataset.place!;
      const top = row.offsetTop;
      const was = before.get(key);
      let slide = was?.slide;
      if (was && was.top !== top) {
        const from = was.top + offsetOf(was.slide) - top;
        was.slide?.animation.cancel();
        slide = slideFrom(row, from);
      } else if (!was && wasShown) fadeIn(row, 60);
      now.set(key, { node: row, top, slide });
    }
    for (const [key, was] of before) if (!now.has(key)) fadeOutCopy(layer.current, was.node, was.top + offsetOf(was.slide));
    places.current = now;

    const mark = node.querySelector<HTMLElement>('[data-selected]');
    const place = selected === undefined ? undefined : now.get(selected);
    if (!mark || !place || selected === undefined) {
      // Nothing is selected any more (a new conversation). A deleted row took its background along.
      if (old && oldTop !== null && now.has(old.key)) {
        const copy = document.createElement('div');
        copy.className = 'h-10 rounded-md bg-primary-container';
        fadeOutCopy(layer.current, copy, oldTop);
      }
      glide.current = null;
    } else if (old?.key !== selected) {
      const slide = oldTop === null ? undefined : slideFrom(mark, oldTop - place.top - offsetOf(place.slide));
      if (oldTop === null && wasShown && before.has(selected)) fadeIn(mark, 0);
      glide.current = { key: selected, slide };
    }
  }, [root, layer, order, selected]);
}
