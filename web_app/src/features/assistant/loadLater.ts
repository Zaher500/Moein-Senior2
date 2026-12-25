// What nothing on screen needs at first (later.ts): asked for as soon as the page is there.

let code: typeof import('./later') | undefined;

export const loadLater = () => import('./later').then((later) => (code = later));
/** For what cannot wait for it: undefined until it is here. */
export const later = () => code;
