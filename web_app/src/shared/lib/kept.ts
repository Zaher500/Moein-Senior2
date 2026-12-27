import { useEffect, useRef, useState } from 'react';

// What was chosen or typed in a window that was closed, for when it is opened again on the same page.
// Another page (also the login page) forgets it: RootLayout.

const kept = new Map<string, unknown>();

/** Without a prefix: all of it. */
export function forgetKept(prefix = '') {
  for (const key of [...kept.keys()]) if (key.startsWith(prefix)) kept.delete(key);
}

/** useState that outlives its window. `fresh`: starts with `initial`, whatever was kept. */
export function useKept<T>(key: string, initial: T | (() => T), fresh = false) {
  const state = useState<T>(() => (!fresh && kept.has(key) ? (kept.get(key) as T) : initial instanceof Function ? initial() : initial));
  const [value] = state;
  const first = useRef(value);
  useEffect(() => {
    // Not what was only offered: it may have changed when the window is opened again.
    if (fresh || value !== first.current) kept.set(key, value);
  }, [key, value, fresh]);
  return state;
}
