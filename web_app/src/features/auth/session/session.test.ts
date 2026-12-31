import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeToken } from '../../../test/fixtures';
import { decodeToken, isExpired } from './jwt';
import {
  GOOGLE_KEY,
  SESSION_KEY,
  getLastEndReason,
  getSession,
  handleUnauthorized,
  loadSession,
  resetSessionForTests,
  signIn,
  signOut,
  startSessionSync,
  subscribeSessionEnded,
} from './sessionStore';

describe('decodeToken', () => {
  it('reads the claims, including a UTF-8 (Arabic) username', () => {
    const claims = decodeToken(makeToken({ userId: '7', username: 'سارة', role: 'STUDENT' }));
    expect(claims).toMatchObject({ userId: '7', username: 'سارة', role: 'STUDENT', studentId: 'student-of-7' });
  });

  it('gives admins no student id', () => {
    expect(decodeToken(makeToken({ role: 'MAIN_ADMIN' }))?.studentId).toBeNull();
  });

  it.each(['', 'abc', 'a.b', 'a.!!!.c', `x.${btoa('{"sub":"1"}')}.y`, `x.${btoa('{"sub":"1","exp":9,"role":"ROOT"}')}.y`])(
    'rejects malformed token %s',
    (token) => {
      expect(decodeToken(token)).toBeNull();
    },
  );

  it('isExpired compares exp with now', () => {
    const claims = decodeToken(makeToken({ expInSeconds: 10 }))!;
    expect(isExpired(claims)).toBe(false);
    expect(isExpired(claims, Date.now() + 10_000)).toBe(true);
  });
});

describe('session store', () => {
  it('signIn stores the token; signOut clears it once', () => {
    const ended = vi.fn();
    subscribeSessionEnded(ended);
    const token = makeToken();
    signIn(token);
    expect(localStorage.getItem(SESSION_KEY)).toBe(token);
    signOut();
    signOut();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(getLastEndReason()).toBe('manual');
  });

  it('signIn refuses an invalid or expired token', () => {
    expect(() => signIn('not-a-jwt')).toThrow();
    expect(() => signIn(makeToken({ expInSeconds: -1 }))).toThrow();
    expect(getSession()).toBeNull();
  });

  it('loadSession drops an expired stored token', () => {
    localStorage.setItem(SESSION_KEY, makeToken({ expInSeconds: -5 }));
    loadSession();
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('handleUnauthorized ignores a token that is no longer current', () => {
    signIn(makeToken({ userId: 'a' }));
    handleUnauthorized(makeToken({ userId: 'b' }));
    expect(getSession()).not.toBeNull();
  });
});

describe('a session that began with Google', () => {
  const reload = () => {
    const stored = { ...localStorage } as Record<string, string>;
    resetSessionForTests();
    for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
    loadSession();
  };

  it('remembers the account across a reload, and only its id and the student', () => {
    signIn(makeToken(), 'google-1');
    expect(getSession()?.googleSub).toBe('google-1');
    expect(JSON.parse(localStorage.getItem(GOOGLE_KEY)!)).toEqual({ userId: 'user-1', sub: 'google-1' });
    reload();
    expect(getSession()?.googleSub).toBe('google-1');
  });

  it.each<[string, () => void]>([
    ['logout', () => signOut()],
    ['a 401', () => handleUnauthorized(getSession()!.token)],
    ['a login with a password', () => signIn(makeToken())],
  ])('%s forgets it', (_, act) => {
    signIn(makeToken(), 'google-1');
    act();
    expect(localStorage.getItem(GOOGLE_KEY)).toBeNull();
    expect(getSession()?.googleSub ?? null).toBeNull();
  });

  it('expired while the page was closed: forgotten', () => {
    localStorage.setItem(GOOGLE_KEY, '{"userId":"user-1","sub":"google-1"}');
    localStorage.setItem(SESSION_KEY, makeToken({ expInSeconds: -5 }));
    loadSession();
    expect(localStorage.getItem(GOOGLE_KEY)).toBeNull();
  });

  it.each(['{"userId":"user-2","sub":"google-1"}', '{"userId":"user-1","sub":5}', 'null', 'oops'])('%s is not of this student', (saved) => {
    localStorage.setItem(GOOGLE_KEY, saved);
    localStorage.setItem(SESSION_KEY, makeToken());
    loadSession();
    expect(getSession()?.googleSub).toBeNull();
  });

  it('another tab logs in with Google, then with the password: this one follows', () => {
    const stop = startSessionSync();
    const fromOther = (token: string, google: string | null) => {
      if (google) localStorage.setItem(GOOGLE_KEY, google);
      else localStorage.removeItem(GOOGLE_KEY);
      localStorage.setItem(SESSION_KEY, token);
      window.dispatchEvent(new StorageEvent('storage', { key: SESSION_KEY, newValue: token }));
    };
    fromOther(makeToken(), '{"userId":"user-1","sub":"google-1"}');
    expect(getSession()?.googleSub).toBe('google-1');
    fromOther(makeToken({ expInSeconds: 500 }), null);
    expect(getSession()?.googleSub).toBeNull();
    stop();
  });
});

describe('expiry', () => {
  let stop: () => void = () => {};
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => stop());

  it('logs out by timer at exp', () => {
    const ended = vi.fn();
    subscribeSessionEnded(ended);
    signIn(makeToken({ expInSeconds: 60 }));
    vi.advanceTimersByTime(59_000);
    expect(getSession()).not.toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(getSession()).toBeNull();
    expect(ended).toHaveBeenCalledWith('expired', 'user-1');
  });

  it('re-checks on visibilitychange when the timer did not fire (laptop asleep)', () => {
    stop = startSessionSync();
    signIn(makeToken({ expInSeconds: 60 }));
    // The clock jumps but no timer runs, as when the machine sleeps.
    vi.setSystemTime(Date.now() + 61_000);
    expect(getSession()).not.toBeNull();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(getSession()).toBeNull();
    expect(getLastEndReason()).toBe('expired');
  });

  it('re-checks on window focus', () => {
    stop = startSessionSync();
    signIn(makeToken({ expInSeconds: 60 }));
    vi.setSystemTime(Date.now() + 61_000);
    window.dispatchEvent(new Event('focus'));
    expect(getSession()).toBeNull();
  });
});

describe('cross-tab sync', () => {
  let stop: () => void = () => {};
  afterEach(() => stop());

  function storageEvent(newValue: string | null) {
    window.dispatchEvent(new StorageEvent('storage', { key: SESSION_KEY, newValue }));
  }

  it('logout in another tab ends this session', () => {
    stop = startSessionSync();
    const ended = vi.fn();
    subscribeSessionEnded(ended);
    signIn(makeToken());
    localStorage.removeItem(SESSION_KEY); // what the other tab did
    storageEvent(null);
    expect(getSession()).toBeNull();
    expect(ended).toHaveBeenCalledWith('otherTab', 'user-1');
  });

  it('login in another tab is adopted', () => {
    stop = startSessionSync();
    const token = makeToken({ userId: 'other' });
    localStorage.setItem(SESSION_KEY, token);
    storageEvent(token);
    expect(getSession()?.claims.userId).toBe('other');
  });

  it('ignores unrelated keys', () => {
    stop = startSessionSync();
    signIn(makeToken());
    window.dispatchEvent(new StorageEvent('storage', { key: 'moein.prefs', newValue: '{}' }));
    expect(getSession()).not.toBeNull();
  });
});
