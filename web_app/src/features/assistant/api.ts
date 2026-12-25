import { request, uploadWithProgress, type UploadOptions } from '../../shared/api/client';

// ChatBot endpoints (docs/Moein-Frontend-API-Reference.md §5). The backend calls a conversation a "session".

export interface Conversation {
  session_id: string;
  title: string;
  created_at: string;
}

export interface ChatMessage {
  message_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  /** Only on answers given in a conversation with files. */
  sources?: Source[] | null;
}

/** Everything the answer was given, not what it used: only the [ref] numbers in its text say that. */
export type Source =
  | { type: 'attachment'; attachment_id: string; original_name: string }
  | { type: 'course'; ref: number; lecture_id: string | null; course_id: string | null; lecture_name: string | null; course_name: string | null };

/** A file of a conversation. */
export interface Attachment {
  attachment_id: string;
  original_name: string;
  detected_type: string;
  size_bytes: number;
  status: 'pending' | 'processing' | 'ready' | 'failed';
  processing_step: string | null;
}

/** Today's use, in the backend's own units. `limit` and `remaining` are null when there is no limit. */
export interface Quota {
  limit: number | null;
  used: number;
  remaining: number | null;
  resets_at: string;
}

export interface ConversationDetail {
  session: Conversation;
  /** Oldest first. */
  messages: ChatMessage[];
}

export interface SendResponse {
  user_message: ChatMessage;
  assistant_message: ChatMessage;
  /** Only in this response; the history does not have them. */
  warnings?: string[] | null;
  /** Null when the backend could not read it. */
  quota?: Quota | null;
}

/** The backend's title for a conversation created without one. */
export const DEFAULT_TITLE = 'New Chat';

/** Longer than the gateway's own 60 s, so its answer (a 500 "Gateway error") arrives first. */
export const SEND_TIMEOUT_MS = 75_000;
/** Deleting also removes attached files, about 5 s each. */
const DELETE_TIMEOUT_MS = 45_000;

export const listConversations = (signal?: AbortSignal) => request<Conversation[]>('/api/chat/sessions/', { signal });

export const getConversation = (id: string, signal?: AbortSignal) => request<ConversationDetail>(`/api/chat/sessions/${id}/`, { signal });

export const createConversation = (title: string) => request<Conversation>('/api/chat/sessions/create/', { method: 'POST', json: { title } });

export const deleteConversation = (id: string) =>
  request<void>(`/api/chat/sessions/${id}/delete/`, { method: 'DELETE', timeoutMs: DELETE_TIMEOUT_MS });

export const sendMessage = (id: string, content: string) =>
  request<SendResponse>(`/api/chat/sessions/${id}/messages/send/`, { method: 'POST', json: { content }, timeoutMs: SEND_TIMEOUT_MS });

/** In a conversation from now on: the backend has no way to take a file back. */
export function uploadAttachment(id: string, file: File, options: Pick<UploadOptions, 'signal' | 'onProgress' | 'onBodySent'>) {
  const form = new FormData();
  form.append('file', file);
  return uploadWithProgress<Attachment>(`/api/chat/sessions/${id}/attachments/upload/`, form, options);
}

export const getAttachment = (id: string, attachmentId: string) => request<Attachment>(`/api/chat/sessions/${id}/attachments/${attachmentId}/`);

export interface LectureName {
  lecture_id: string;
  lecture_name: string;
  course_id: string;
  course_name: string;
}

/** The student's lectures among `ids`, as they are called now. A deleted one is left out. */
export const lectureNames = (ids: readonly string[], signal?: AbortSignal) =>
  request<{ lectures: LectureName[] }>('/api/lectures/names/', { query: { ids: ids.join() }, signal });
