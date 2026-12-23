// The lecture's stored file: where to fetch it, what kind it is, and what to call it when saved.

export type FileKind = 'pdf' | 'docx' | 'pptx' | 'other';

/** PDFs up to this size get an automatic first-page thumbnail; bigger ones wait for "Open". */
export const PREVIEW_MAX_BYTES = 20 * 1024 * 1024;

const MEDIA_PATH = /^\/api\/media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^/]+\/$/i;

/**
 * The /api/media/... path of the list's `file_url`. The backend builds that URL from its own
 * GATEWAY_URL (an ngrok host by default), so only the path is kept and fetched from our API base.
 * Null when there is no usable path.
 */
export function mediaPath(fileUrl: string | null): string | null {
  if (!fileUrl) return null;
  let path: string;
  try {
    path = new URL(fileUrl, 'http://placeholder.invalid').pathname;
  } catch {
    return null;
  }
  return MEDIA_PATH.test(path) ? path : null;
}

/** The stored name's extension, lower case, without the dot ("" when there is none). */
export function fileExtension(storedName: string | null): string {
  const match = storedName?.match(/\.([a-z0-9]{1,8})$/i);
  return match ? match[1].toLowerCase() : '';
}

export function fileKind(storedName: string | null): FileKind {
  const ext = fileExtension(storedName);
  return ext === 'pdf' || ext === 'docx' || ext === 'pptx' ? ext : 'other';
}

// Not allowed in file names on Windows, macOS or Linux, plus control characters.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
// Bidi controls could make "abc‮fdp.exe" look like "abcexe.pdf".
const BIDI_CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const MAX_BASE_LENGTH = 100;

/**
 * The name to save a file under: the lecture name made safe, plus the given extension.
 * "Week 3: Joins / Indexes" + "pdf" → "Week 3 Joins Indexes.pdf". Arabic is kept.
 */
export function downloadName(lectureName: string, ext: string, fallback = 'lecture'): string {
  let base = lectureName
    .replace(BIDI_CONTROLS, '')
    .replace(UNSAFE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Leading dots hide the file; trailing dots and spaces are dropped by Windows.
    .replace(/^[.\s]+|[.\s]+$/g, '');
  // Cut by characters, not UTF-16 units, so an emoji or a surrogate pair is never split.
  const chars = Array.from(base);
  if (chars.length > MAX_BASE_LENGTH) base = chars.slice(0, MAX_BASE_LENGTH).join('').trim();
  if (!base) base = fallback;
  if (WINDOWS_RESERVED.test(base)) base = `${base}_`;
  return ext ? `${base}.${ext}` : base;
}

/**
 * Saves a Blob through a temporary link. The object URL is revoked once the browser has taken it
 * (or at once by the returned cleanup, e.g. when the page unmounts).
 */
export function saveBlob(blob: Blob, name: string): () => void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  let revoked = false;
  const revoke = () => {
    if (revoked) return;
    revoked = true;
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  };
  const timer = setTimeout(revoke, 10_000);
  return revoke;
}
