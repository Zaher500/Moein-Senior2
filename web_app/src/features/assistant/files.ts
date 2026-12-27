import { canSendAgain, type UploadRefusal } from '../../shared/api/errors';
import type { ChatMessage } from './api';

// Files for the assistant, before they are uploaded. Everything that can be checked here is checked
// here, by the file's content: the backend counts refused uploads toward its 10 an hour, and an
// uploaded file cannot be taken back. What only the server can tell (pages, password, damage) comes
// later, while the file is being prepared.
// Limits: AI_ChatBot_service/core/settings.py (CHAT_ATTACHMENT_*), and the same types and size in the gateway
// (UPLOAD_RULES["CHATBOT"]), which also wants the name's ending to fit the content (`withRightEnding`).

export const MAX_FILES = 3;
export const MAX_MB = 15;
const MAX_BYTES = MAX_MB * 1024 * 1024;
export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.jfif,application/pdf,image/png,image/jpeg';
/** The backend removes the files of a conversation after this long without a message. */
const KEPT_MS = 30 * 24 * 3_600_000;

export type FileKind = 'pdf' | 'image';
/** Why a file was not added to the question. */
export type NotAdded = 'type' | 'size' | 'empty' | 'unreadable' | 'count';
/** Why a file of a question that was sent did not make it. */
export type FileFailure = 'notUploaded' | 'unknown' | 'limit' | 'pages' | 'password' | 'damaged' | 'unreadable' | UploadRefusal;

/** The file itself is fine: it can be uploaded again. */
export const canRetry = (why: FileFailure | undefined) => why === 'notUploaded' || why === 'unknown' || (!!why && canSendAgain(why));

export interface ChatFile {
  /** Ours. The File itself is only in memory (sendStore.ts). */
  readonly key: string;
  readonly name: string;
  readonly size: number;
  readonly kind: FileKind;
  /** A small picture of an image, as a data URL, so it survives a reload. */
  readonly thumb?: string;
  /** The backend's id: the file is in the conversation now, for good. */
  readonly id?: string;
  /** Moein can read it. */
  readonly ready?: boolean;
  /** All of it was sent, and no answer came yet: it may be there. */
  readonly maybe?: boolean;
  readonly why?: FileFailure;
  /** Not one of this question's files: another one the conversation waits for. */
  readonly other?: boolean;
}

const PNG = '\x89PNG\r\n\x1a\n';
const JPEG = '\xff\xd8\xff';
/** The first bytes, as the backend reads them (file_signature.py). The name says nothing. */
const SIGNATURES: ReadonlyArray<[FileKind, string]> = [
  ['pdf', '%PDF-'],
  ['image', PNG],
  ['image', JPEG],
];
const startOf = async (file: File) => String.fromCharCode(...new Uint8Array(await file.slice(0, 8).arrayBuffer()));

/** What a file of each kind is called: a right name, the ending it gets, its type, its name when it has none. */
const NAMES = [
  ['%PDF-', /[^.]\.pdf$/i, 'pdf', 'application/pdf', 'document'],
  [PNG, /[^.]\.png$/i, 'png', 'image/png', 'image'],
  [JPEG, /[^.]\.jpe?g$/i, 'jpg', 'image/jpeg', 'image'],
] as const;
/** Endings that say what a file is: the wrong one is replaced. Anything else after a dot is part of the name. */
const FILE_ENDING = /\.(pdf|docx?|pptx?|txt|png|jpe?g|jfif|jpe|jif|pjpe?g|pjp|webp|gif|bmp|hei[cf]|avif|tiff?)?$/i;

/**
 * A good PDF, PNG or JPEG whose name ends wrong (a PNG called .jpg, a PDF without an ending) gets the right one: the
 * gateway would refuse it for its name. Everything else stays as it is. ChatBot only shows the name.
 */
export async function withRightEnding(file: File): Promise<File> {
  const start = await startOf(file).catch(() => '');
  const [, right, ending, type, unnamed] = NAMES.find(([signature]) => start.startsWith(signature)) ?? [];
  if (!right || right.test(file.name)) return file;
  const name = file.name.trim().replace(FILE_ENDING, '') || unnamed;
  return new File([file], `${name}.${ending}`, { type, lastModified: file.lastModified });
}

const THUMB_PX = 96;

/** A square cut from the middle. Throws when the image cannot be opened. */
async function thumbnail(file: File): Promise<string | undefined> {
  if (typeof createImageBitmap !== 'function') return undefined;
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = THUMB_PX;
  const side = Math.min(image.width, image.height);
  canvas.getContext('2d')?.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, THUMB_PX, THUMB_PX);
  image.close();
  return canvas.toDataURL('image/webp', 0.8);
}

export async function inspect(file: File): Promise<Pick<ChatFile, 'kind' | 'thumb'> | NotAdded> {
  try {
    // Reading a folder that was dropped fails here.
    const start = await startOf(file);
    if (file.size === 0) return 'empty';
    const kind = SIGNATURES.find(([, signature]) => start.startsWith(signature))?.[0];
    if (!kind) return 'type';
    if (file.size > MAX_BYTES) return 'size';
    return { kind, thumb: kind === 'image' ? await thumbnail(file) : undefined };
  } catch {
    return 'unreadable';
  }
}

/** "820 KB", "2.4 MB". */
export function fileSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1).replace('.0', '')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The ids of the files this conversation has, from its last answer that lists them. */
export function filesInHistory(messages: readonly ChatMessage[], now = Date.now()): string[] {
  const last = messages.at(-1);
  if (!last || now - Date.parse(last.created_at) > KEPT_MS) return [];
  const sources = messages.filter((m) => m.sources?.some((s) => s.type === 'attachment')).at(-1)?.sources ?? [];
  return sources.flatMap((s) => (s.type === 'attachment' ? [s.attachment_id] : []));
}
