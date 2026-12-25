import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ListMemory } from './listMotion';
import { later, loadLater } from './loadLater';

/**
 * The conversation list in motion (listMotion.ts). `root` (positioned) holds rows and headings marked
 * `data-place="<key>"`; the selected row has a `[data-selected]` background inside. `layer` is an empty,
 * aria-hidden box for the copies. `order` changes when the rows do.
 */
export function useListMotion(root: RefObject<HTMLElement | null>, layer: RefObject<HTMLElement | null>, order: string, selected: string | undefined) {
  const memory = useRef<ListMemory>({ places: new Map(), glide: null });
  useLayoutEffect(() => {
    const move = () => later()?.moveList(memory.current, root.current, layer.current, selected);
    if (later()) return move();
    // Its code is on its way: remember the places as soon as it is here, so that the next change moves.
    let current = true;
    void loadLater().then(
      () => current && move(),
      () => {}, // without it the list changes without moving
    );
    return () => {
      current = false;
    };
  }, [root, layer, order, selected]);
}
