// The Notification service in memory for one student, as Notification_Service/notifications/views.py answers: for the
// unit tests (msw), the browser tests (e2e/notificationSupport.ts) and the preview.
// No app code here, so all can import it.

/** What summarizer/consumer.py and stt/consumer.py send. */
export const MESSAGES = {
  summaryStarted: ['summary', 'The lecture is being summarized'],
  summaryReady: ['summary', 'The lecture summary is ready'],
  summaryFailed: ['summary', 'The lecture summarization failed'],
  transcriptStarted: ['transcribe', 'the audio is processing'],
  transcriptReady: ['transcribe', 'the audio is completed'],
  transcriptFailed: ['transcribe', 'the audio failed to process'],
} satisfies Record<string, [type: string, message: string]>;

export function notificationServer() {
  const server = {
    /** Oldest first. A restart empties it. */
    list: [] as Array<{ id: string; message: string; type: string; is_read: boolean }>,
    down: false,
    /** Marking these ids as read fails. */
    refuse: new Set<string>(),
    add(kind: keyof typeof MESSAGES, { count = 1, read = false } = {}) {
      const [type, message] = MESSAGES[kind];
      return Array.from({ length: count }, () => {
        const id = crypto.randomUUID();
        server.list.push({ id, message, type, is_read: read });
        return id;
      });
    },
    answer(method: string, body: Record<string, unknown> = {}): { status: number; body: unknown } {
      if (server.down || server.refuse.has(String(body.notification_id))) return { status: 503, body: { error: 'Cannot connect to service' } };
      if (method === 'GET') return { status: 200, body: structuredClone(server.list) };
      const found = server.list.find(({ id }) => id === body.notification_id);
      if (found) found.is_read = true;
      return { status: 200, body: { message: 'Notification marked as read' } };
    },
  };
  return server;
}
export type NotificationServer = ReturnType<typeof notificationServer>;
