import { useSyncExternalStore } from 'react';
import { getSession, subscribeSessionEnded } from '../auth/session';

export const STUDENT_PERMISSIONS = ['VIEW_STUDENTS', 'EDIT_STUDENTS', 'DELETE_STUDENTS'] as const;
export const COURSE_PERMISSIONS = ['VIEW_COURSES', 'CREATE_COURSES', 'EDIT_COURSES', 'DELETE_COURSES'] as const;
export const PERMISSIONS = [...STUDENT_PERMISSIONS, ...COURSE_PERMISSIONS];
export type Permission = (typeof PERMISSIONS)[number];
export const isPermission = (code: string): code is Permission => (PERMISSIONS as string[]).includes(code);

// What the server refused (a 403), for this login only: the main admin may have given the permission since then.
// Kept in the browser, so a new load of the page and other tabs know it too. The login is named by whose it is and
// when it ends, never by its token.
export const REFUSED_KEY = 'moein.admin.refused';
/** If the browser keeps nothing: at least until the page is loaded again. */
let memory: string | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

function keep(value: string | null) {
  memory = value;
  try {
    if (value) localStorage.setItem(REFUSED_KEY, value);
    else localStorage.removeItem(REFUSED_KEY);
  } catch {
    // Storage is blocked.
  }
  changed();
}

/** "whose login|CODE,CODE" */
function read(): string | null {
  try {
    return localStorage.getItem(REFUSED_KEY) ?? memory;
  } catch {
    return memory;
  }
}

function login(): string | null {
  const claims = getSession()?.claims;
  return claims ? `${claims.userId}.${claims.exp}` : null;
}

/** The codes, as one text: the same text means that nothing changed. */
function refusedNow(): string {
  const [whose, codes = ''] = read()?.split('|') ?? [];
  return whose === login() ? codes : '';
}

export const wasRefused = (permission: string) => refusedNow().split(',').includes(permission);

export function noteDenied(permission: string) {
  const whose = login();
  const codes = refusedNow().split(',').filter(Boolean);
  if (whose && !codes.includes(permission)) keep(`${whose}|${[...codes, permission].join(',')}`);
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === REFUSED_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  const stop = subscribeSessionEnded(() => keep(null));
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
    stop();
  };
}

/** What to show: everything, until the server says no. (/api/me/ does not say what an admin may do.) */
export function useCan() {
  const refused = useSyncExternalStore(subscribe, refusedNow).split(',');
  return (permission: Permission | 'MAIN_ADMIN') => !refused.includes(permission);
}
