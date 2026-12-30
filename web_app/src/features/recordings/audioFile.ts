import type { ErrorText } from '../../shared/api/messages';
import type { UploadRefusal } from '../../shared/api/errors';

// Which files can be sent: api_gateway/gateway/middleware/file_validation.py, "STT".

/** What is said about a file or its upload: the texts all uploads share, or the recordings' own. */
export type Said = ErrorText | { key: `recordings.upload.${'wrongType' | 'failed' | 'notTaken' | 'notStarted'}`; params?: undefined };

const EXTENSIONS = ['.mp3', '.wav', '.m4a', '.ogg', '.opus', '.webm', '.flac'];
export const ACCEPT = EXTENSIONS.join();
export const MAX_MB = 100;

const TOO_LARGE: ErrorText = { key: 'errors.lectureFileTooLarge', params: { max: MAX_MB } };
const EMPTY: ErrorText = { key: 'errors.lectureFileEmpty' };

export function checkAudio(file: File): Said | null {
  if (!EXTENSIONS.some((ending) => file.name.toLowerCase().endsWith(ending))) return { key: 'recordings.upload.wrongType' };
  if (file.size === 0) return EMPTY;
  return file.size > MAX_MB * 1024 * 1024 ? TOO_LARGE : null;
}

/** An .opus file is an Ogg file. The gateway knows it only by that ending. */
export const toSend = (file: File) => (/\.opus$/i.test(file.name) ? new File([file], file.name.replace(/\.opus$/i, '.ogg'), { type: 'audio/ogg' }) : file);

/** What the gateway said about the file. */
export const REFUSED: Record<UploadRefusal, Said> = {
  broken: { key: 'errors.fileBroken' },
  empty: EMPTY,
  size: TOO_LARGE,
  content: { key: 'errors.fileContent' },
  unsafe: { key: 'errors.fileUnsafe' },
  refused: { key: 'errors.fileRefused' },
  scanSlow: { key: 'recordings.upload.notTaken' },
  scanOff: { key: 'recordings.upload.notTaken' },
  notTaken: { key: 'recordings.upload.notTaken' },
};
