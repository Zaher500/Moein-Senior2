import { subscribeSessionEnded } from '../auth/session';
import { createDeleteQueue } from '../../shared/undo/deleteQueue';
import { deleteConversation } from './api';

export interface DeletedConversation {
  id: string;
  name: string;
}

/** Conversations being deleted, with undo (shared/undo/deleteQueue.ts). They are hidden meanwhile. */
export const conversationDeletes = createDeleteQueue<DeletedConversation>({
  keyOf: (item) => item.id,
  send: (item) => deleteConversation(item.id),
  onSessionEnded: subscribeSessionEnded,
});
