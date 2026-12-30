import type { AppNotification } from './api';

export type NotificationKind = 'summaryReady' | 'summaryFailed' | 'transcriptReady' | 'transcriptFailed';

/** Word for word what the services send (summarizer/consumer.py, stt/consumer.py). Anything else is not shown and not
 * counted: "has started" is no news, and the student never reads the backend's English. */
const KINDS: Record<string, NotificationKind | undefined> = {
  'summary: The lecture summary is ready': 'summaryReady',
  'summary: The lecture summarization failed': 'summaryFailed',
  'transcribe: the audio is completed': 'transcriptReady',
  'transcribe: the audio failed to process': 'transcriptFailed',
};

export interface NotificationLine {
  key: string;
  kind: NotificationKind;
  unread: boolean;
  ids: string[];
}

/**
 * One line for all the unread ones of a kind and one for the read ones: they have neither a name nor a time, so five
 * of a kind would be five times the same line. The unread lines first, and the newest kind first.
 */
export function toLines(list: readonly AppNotification[], readHere: ReadonlySet<string>): NotificationLine[] {
  const unread = new Map<NotificationKind, string[]>();
  const read = new Map<NotificationKind, string[]>();
  for (const { id, type, message, is_read } of [...list].reverse()) {
    const kind = KINDS[`${type}: ${message}`];
    if (!kind) continue;
    const lines = is_read || readHere.has(id) ? read : unread;
    lines.set(kind, [...(lines.get(kind) ?? []), id]);
  }
  return [
    ...[...unread].map(([kind, ids]) => ({ key: kind, kind, unread: true, ids })),
    // A line that is read now stays the same line on the screen, with the older read ones in it.
    ...[...read].map(([kind, ids]) => ({ key: unread.has(kind) ? `${kind}-read` : kind, kind, unread: false, ids })),
  ];
}
