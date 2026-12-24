import { queryOptions, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { DEFAULT_TITLE, getConversation, listConversations, type Conversation } from './api';
import { sendStore } from './sendStore';

export function useConversations() {
  return useQuery({ queryKey: queryKeys.assistant.list(), queryFn: ({ signal }) => listConversations(signal) });
}

/** Also used to load a conversation ahead, when the student is about to open it. */
export const conversationQuery = (id: string) =>
  queryOptions({
    queryKey: queryKeys.assistant.detail(id),
    queryFn: async ({ signal }) => {
      const readAt = Date.now();
      const detail = await getConversation(id, signal);
      // Every read may tell how a question that was being sent ended.
      sendStore.observe(id, detail, readAt);
      return detail;
    },
  });

export function useConversation(id: string, enabled: boolean) {
  return useQuery({ ...conversationQuery(id), enabled });
}

/** The backend's default title is English: null, so the page shows its own words. */
export const titleOf = (conversation: Pick<Conversation, 'title'>) => {
  const title = conversation.title.trim();
  return title && title !== DEFAULT_TITLE ? title : null;
};

export interface DayGroup {
  day: 'today' | 'yesterday' | 'earlier';
  conversations: Conversation[];
}

/** Newest first, by the day they were started in the student's time zone (the backend has no last-activity time). */
export function groupByDay(conversations: readonly Conversation[], now: number): DayGroup[] {
  const date = new Date(now);
  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const yesterday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1).getTime();
  const groups: Record<DayGroup['day'], Conversation[]> = { today: [], yesterday: [], earlier: [] };
  for (const c of [...conversations].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    const at = Date.parse(c.created_at);
    groups[at >= today ? 'today' : at >= yesterday ? 'yesterday' : 'earlier'].push(c);
  }
  return (['today', 'yesterday', 'earlier'] as const).filter((day) => groups[day].length > 0).map((day) => ({ day, conversations: groups[day] }));
}
