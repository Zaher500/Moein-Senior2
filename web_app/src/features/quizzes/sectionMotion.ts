import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { canAnimate, EASE_ENTER } from '../../shared/lib/motion';

const MOVE_MS = 360;

/**
 * A quiz that changes its state goes to another section: it glides there and the others make room, instead
 * of everything jumping. Only then: not for a search, for quizzes that are loaded later, or for a delete.
 * `sections`: the section of each quiz. The nodes: [data-section], and in them [data-quiz-row].
 */
export function useSectionMotion(root: RefObject<HTMLElement | null>, sections: ReadonlyMap<string, string>) {
  const before = useRef<{ sections: ReadonlyMap<string, string>; tops: Map<string, number> } | null>(null);
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return void (before.current = null);
    const old = before.current;
    const moved = old && [...sections].find(([id, section]) => old.sections.has(id) && old.sections.get(id) !== section)?.[0];
    const tops = new Map<string, number>();
    const start = node.getBoundingClientRect().top;
    const measure = (element: HTMLElement, key: string) => {
      const top = element.getBoundingClientRect().top - start;
      tops.set(key, top);
      return (old?.tops.get(key) ?? top) - top;
    };
    const glide = (element: HTMLElement, by: number) => {
      if (Math.abs(by) > 1) element.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: MOVE_MS, easing: EASE_ENTER });
    };
    for (const section of node.querySelectorAll<HTMLElement>('[data-section]')) {
      const by = measure(section, section.dataset.section!);
      const rows = [...section.querySelectorAll<HTMLElement>('[data-quiz-row]')].map((row) => [row, measure(row, row.dataset.quizRow!)] as const);
      if (!moved || !canAnimate(node)) continue;
      glide(section, by);
      for (const [row, rowBy] of rows) glide(row, rowBy - by);
    }
    // Its row is a new one: the focus stays on the quiz.
    if (moved && focused.current === moved && document.activeElement === document.body) node.querySelector<HTMLElement>(`[data-quiz-row="${CSS.escape(moved)}"] a`)?.focus({ preventScroll: true });
    before.current = { sections, tops };
  });
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      focused.current = (event.target as Element).closest<HTMLElement>('[data-quiz-row]')?.dataset.quizRow ?? null;
    };
    // Not when its row goes: that is the one to find again.
    const onBlur = ({ target }: FocusEvent) => queueMicrotask(() => (target as Element).isConnected && document.activeElement === document.body && (focused.current = null));
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
    };
  }, []);
}
