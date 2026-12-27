import type { RefObject } from 'react';

/**
 * One character, or the Arabic keys that type two ("لا", "لأ"…). Chrome on Windows has no name for those:
 * it says "Unidentified", and types both letters. Other browsers name them by their letters.
 */
const typesText = ({ key, code }: KeyboardEvent) =>
  key === 'Unidentified' ? /^Key[A-Z]$/.test(code) : key !== ' ' && ([...key].length === 1 || /^\p{Script=Arabic}+$/u.test(key));
/** Has keys of its own. */
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const CONTROL = 'a, button, summary, [tabindex="0"], [role="menu"] *';

/**
 * Typing anywhere on the page goes to the message box: it gets the focus on the key press, before
 * the browser puts the character in, so the first one is not lost. Not on phones, in another field,
 * behind a dialog or an open menu, or while the keyboard is on a control. Space and Enter stay with the page.
 */
export function listenForTyping(box: RefObject<HTMLTextAreaElement | null>): () => void {
  const onKey = (event: KeyboardEvent) => {
    const node = box.current;
    if (!node || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey) return;
    // AltGr types characters, and Windows reports it as Ctrl+Alt.
    if ((event.ctrlKey || event.altKey) && !event.getModifierState('AltGraph')) return;
    if (!typesText(event) || window.matchMedia('(pointer: coarse)').matches) return;
    const at = document.activeElement;
    if (at?.matches(FIELD) || (at?.matches(CONTROL) && at.matches(':focus-visible'))) return;
    if (node.closest('[inert]') || document.querySelector('dialog:modal, [aria-expanded="true"]')) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}
