import { request } from '../../shared/api/client';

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
