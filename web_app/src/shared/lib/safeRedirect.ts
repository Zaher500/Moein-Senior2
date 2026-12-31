const AUTH_PAGES = ['/login', '/signup', '/verify-email', '/forgot-password', '/reset-password'];

/**
 * Returns `next` only if it is a path inside this app; otherwise `fallback`.
 * Blocks open redirects ("//evil.com", "https://…", "/\\evil.com") and loops back to auth pages.
 */
export function safeRedirect(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if ([...next].some((ch) => ch.charCodeAt(0) < 0x20)) return fallback; // control characters
  const pathname = next.split(/[?#]/)[0];
  if (AUTH_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`))) return fallback;
  return next;
}
