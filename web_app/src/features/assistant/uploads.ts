import { isApiError, uploadRefusal, type ApiError } from '../../shared/api/errors';
import { getAttachment, uploadAttachment, type Attachment } from './api';
import type { FileFailure } from './files';

// The two requests a file needs, with every way they can end. What happens next is in sendStore.ts.

export type UploadEnd =
  | { end: 'saved'; saved: Attachment }
  /** The conversation is gone. */
  | { end: 'gone' }
  /** Too many uploads this hour: nothing was saved. */
  | { end: 'wait'; error: ApiError }
  | { end: 'failed'; why: FileFailure };

/**
 * `onSent`: the whole file has left this device. From then on a lost connection means it may be in
 * the conversation, and the backend cannot be asked (it has no list of a conversation's files).
 */
export async function upload(id: string, file: File, options: { signal: AbortSignal; onPercent: (percent: number) => void; onSent: () => void }): Promise<UploadEnd> {
  let sent = false;
  try {
    const saved = await uploadAttachment(id, file, {
      signal: options.signal,
      onProgress: (loaded, total) => total > 0 && options.onPercent(Math.floor((loaded / total) * 100)),
      onBodySent: () => {
        sent = true;
        options.onSent();
      },
    });
    return { end: 'saved', saved };
  } catch (error) {
    if (!isApiError(error)) return { end: 'failed', why: 'unreadable' };
    const refusal = uploadRefusal(error);
    if (refusal) return { end: 'failed', why: refusal };
    if (error.status === 404) return { end: 'gone' };
    if (error.status === 429) return { end: 'wait', error };
    if (error.status >= 400 && error.status < 500) return { end: 'failed', why: error.status === 409 ? 'limit' : 'unreadable' };
    // The backend's own 500: it could not store the file. Any other 5xx is the gateway's, and says nothing.
    const notSaved = !sent || error.message === 'Failed to store attachment';
    return { end: 'failed', why: notSaved ? 'notUploaded' : 'unknown' };
  }
}

export type FileState = { state: 'ready' | 'failed' | 'waiting'; file: Attachment; why?: FileFailure } | { state: 'gone' | 'missing' | 'offline' };

/** processing_step of a failed file (attachment_processor.py). The other values say nothing a student could use. */
const FAILED: Record<string, FileFailure> = { page_limit: 'pages', encrypted: 'password', corrupted: 'damaged' };

export async function readState(id: string, fileId: string): Promise<FileState> {
  try {
    const file = await getAttachment(id, fileId);
    if (file.status === 'ready') return { state: 'ready', file };
    if (file.status === 'failed') return { state: 'failed', file, why: FAILED[file.processing_step ?? ''] ?? 'unreadable' };
    return { state: 'waiting', file };
  } catch (error) {
    if (!isApiError(error) || error.status !== 404) return { state: 'offline' };
    return { state: error.message.includes('ChatSession') ? 'gone' : 'missing' };
  }
}
