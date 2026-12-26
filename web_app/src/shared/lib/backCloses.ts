// Back (the button, or the gesture on phones) closes the window that is open, and the page behind it stays.
// The router never hears of it. Chrome on Android asks the window itself (its "cancel" event) and does not
// come here.
//
// - Usually the browser has gone back one page of the app: the step is taken again, forward.
// - On the first page of the visit it would leave the site, and no script can stop that. So a second entry for
//   the same page is put on top of it when a window opens. Later, with no window open, Back goes over it.

interface EntryState {
  idx?: number;
  /** The second entry. */
  extra?: true;
}
const stateOf = (state: unknown) => (state ?? {}) as EntryState;

const open: Array<() => void> = [];
/** The router's number of the page on the screen; 0 is the first of the visit. */
let index = 0;
let withExtra = false;

/** After each navigation (RootLayout). */
export function noteEntry() {
  index = stateOf(window.history.state).idx ?? 0;
  if (index === 0 && stateOf(window.history.state).extra) withExtra = true; // after a refresh
}

/** Set while a step of our own is on its way: what to do when it has arrived. */
let arrived: (() => void) | null = null;

function protect() {
  if (index !== 0 || withExtra) return;
  window.history.pushState({ ...stateOf(window.history.state), extra: true }, '');
  withExtra = true;
}

function onPopState(event: PopStateEvent) {
  const to = stateOf(event.state);
  if (arrived) {
    event.stopImmediatePropagation();
    arrived();
    arrived = null;
  } else if (index === 0) {
    if (!withExtra || to.idx || to.extra) return;
    // From the second entry to the first: the same page.
    event.stopImmediatePropagation();
    withExtra = false;
    if (!open.length) return window.history.go(-1);
    open.at(-1)!();
    // Still open: a request is running.
    setTimeout(() => open.length && protect(), 0);
  } else if (open.length) {
    event.stopImmediatePropagation();
    // The browser scrolls to where the other page was: undone when the step is taken again.
    const { scrollX, scrollY } = window;
    arrived = () => requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
    window.history.go(index - (to.idx ?? index - 1) || 1);
    open.at(-1)!();
  }
}

/** Before the router is made: the browser asks in the order of the listeners. */
export const listenForBack = () => window.addEventListener('popstate', onPopState);

/** Until the returned function is called. The last window that was opened closes first. */
export function backCloses(close: () => void): () => void {
  if (!open.length) {
    noteEntry();
    protect();
  }
  open.push(close);
  return () => void open.splice(open.lastIndexOf(close), 1);
}
