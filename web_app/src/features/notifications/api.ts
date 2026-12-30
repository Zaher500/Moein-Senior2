import { request } from '../../shared/api/client';

export interface AppNotification {
  id: string;
  message: string;
  type: string;
  is_read: boolean;
}

/** Oldest first, without a time or a name. The service keeps them in memory: after a restart there are none. */
export async function getNotifications(signal?: AbortSignal): Promise<AppNotification[]> {
  const list = await request<unknown>('/api/notifications/user-notifications/', { signal });
  return Array.isArray(list) ? (list as AppNotification[]) : [];
}

export const markAsRead = (id: string) => request<unknown>('/api/notifications/mark-as-read/', { method: 'POST', json: { notification_id: id } });
