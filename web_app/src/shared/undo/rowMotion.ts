import { animateGhostOut, createExitGhost } from '../lib/exitGhost';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS } from '../lib/motion';

const GLIDE_MS = 320;
let running: Animation[] = [];

const inSight = ({ top, bottom }: DOMRect) => bottom > 0 && top < window.innerHeight;
const parentOf = (node: HTMLElement) => node.parentElement?.closest<HTMLElement>('[data-glide]') ?? null;

/**
 * A row that is deleted fades out where it was, and what is below moves up; after "Undo" the others make room
 * and it fades in. The nodes: [data-glide="id"] on each row, and [data-glide=""] on a block that moves with
 * them (it may hold rows of its own). `change` makes React draw the new list before the next frame.
 */
export function glideRows(ids: readonly string[], change: () => void) {
  const nodes = () => [...document.querySelectorAll<HTMLElement>('[data-glide]')];
  if (!canAnimate(document.body)) return change();
  const before = new Map(nodes().map((node) => [node, node.getBoundingClientRect()]));
  change();
  if (!before.size) return;
  // React draws in a microtask that it asked for before this one.
  queueMicrotask(() => {
    for (const animation of running) animation.cancel(); // what still moved goes on from where it was
    running = [];
    for (const [node, rect] of before) {
      if (node.isConnected || !ids.includes(node.dataset.glide!) || !inSight(rect)) continue;
      // The last one takes its block with it.
      const block = parentOf(node);
      const gone = block && !block.isConnected && before.has(block) ? block : node;
      const ghost = createExitGhost(gone, before.get(gone)!);
      if (!ghost) continue;
      // Nothing that looks for a row's link (to focus it) may find the copy's.
      for (const link of ghost.querySelectorAll('a')) for (const name of Object.keys(link.dataset)) delete link.dataset[name];
      ghost.style.zIndex = '1'; // under the header, and under the scrim of the dialog that just closed
      animateGhostOut(ghost, ghost, [{ opacity: 1 }, { opacity: 0 }]);
    }
    const moves = new Map(
      nodes().map((node) => {
        const now = node.getBoundingClientRect();
        const old = before.get(node);
        return [node, { x: old ? old.left - now.left : 0, y: old ? old.top - now.top : 0, isNew: !old, seen: inSight(now) || (!!old && inSight(old)) }] as const;
      }),
    );
    for (const [node, { x, y, isNew, seen }] of moves) {
      if (!seen) continue;
      if (isNew) {
        const enters = node.classList.contains('item-enter') || moves.get(parentOf(node)!)?.isNew;
        if (!enters) running.push(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER }));
        continue;
      }
      const block = moves.get(parentOf(node)!); // it is carried along
      const dx = x - (block?.x ?? 0);
      const dy = y - (block?.y ?? 0);
      if (Math.abs(dx) + Math.abs(dy) > 1) running.push(node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: GLIDE_MS, easing: EASE_ENTER }));
    }
  });
}
