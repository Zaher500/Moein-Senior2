import { animateGhostOut, createExitGhost } from '../../shared/lib/exitGhost';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS } from '../../shared/lib/motion';

/** The files above the message box, by key: the card, where it is on screen, and its place in the list. */
export type Tray = Map<string, { node: HTMLElement; rect: DOMRect; left: number }>;

/** Cards that stay slide to their new place; the ones that are gone fade where they were (FileTray.tsx). */
export function moveTray(before: Tray, now: Tray) {
  for (const [key, { node, left }] of now) {
    const x = (before.get(key)?.left ?? left) - left;
    if (x && canAnimate(node)) node.animate([{ transform: `translateX(${x}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER });
  }
  for (const [key, { node, rect }] of before) {
    const ghost = now.has(key) ? null : createExitGhost(node, rect);
    if (ghost) animateGhostOut(ghost, ghost, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.96)' }]);
  }
}
