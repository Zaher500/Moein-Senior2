import type { Recording } from './api';

// What the pages say about a recording, worked out from the service's two states.

/** noSummary: the transcript is there, its summary failed. */
export type RecordingState = 'waiting' | 'transcribing' | 'summarizing' | 'ready' | 'noSummary' | 'failed';

type States = Pick<Recording, 'status' | 'summary_status'>;

export function stateOf({ status, summary_status: summary }: States): RecordingState {
  if (status === 'failed') return 'failed';
  if (status === 'queued') return 'waiting';
  if (status !== 'completed') return 'transcribing';
  if (summary === 'completed') return 'ready';
  return summary === 'failed' ? 'noSummary' : 'summarizing';
}

export const isUnfinished = (recording: States) => ['waiting', 'transcribing', 'summarizing'].includes(stateOf(recording));

/** The service deletes only these (mongo_store.py, mark_job_for_deletion). */
export const canDelete = ({ status, summary_status: summary }: States) =>
  (status === 'completed' && (summary === 'completed' || summary === 'failed')) || (status === 'failed' && summary !== 'queued' && summary !== 'processing');

/** "2026-12-30T21:30:00.123" is in UTC; the browser would read it as local time. */
export const timeOf = ({ created_at }: Pick<Recording, 'created_at'>) => Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(created_at) ? created_at : `${created_at}Z`);

/** Without the ending of the file. */
export const nameOf = ({ original_file_name: name }: Pick<Recording, 'original_file_name'>) => name.replace(/(?<=.)\.[^.\s]{1,5}$/, '');

const MINUTE = 60_000;
/** From here a recording takes longer than usual. */
export const LATE_AFTER_MS = 30 * MINUTE;
export const isLate = (recording: Recording, now: number) => isUnfinished(recording) && now - timeOf(recording) >= LATE_AFTER_MS;

/** When to look at the list again: often for a new recording, seldom for an old one. False: all are finished. */
export function checkDelay(recordings: readonly Recording[] | undefined, now = Date.now()): number | false {
  const ages = recordings?.filter(isUnfinished).map((recording) => now - timeOf(recording)) ?? [];
  if (!ages.length) return false;
  const age = Math.min(...ages);
  return age < 3 * MINUTE ? 10_000 : age < 10 * MINUTE ? 20_000 : MINUTE;
}

/** A paragraph longer than this is hard to read. */
const LONG = 700;
const ENOUGH = 350;
/** The transcript's own paragraphs; a very long one is cut between two sentences. */
export function paragraphsOf(transcript: string): string[] {
  return transcript
    .split(/\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .flatMap((paragraph) => {
      if (paragraph.length <= LONG) return [paragraph];
      const parts = [''];
      for (const sentence of paragraph.split(/(?<=[.!?؟…])\s+/)) {
        const last = parts.length - 1;
        if (parts[last].length >= ENOUGH) parts.push(sentence);
        else parts[last] = parts[last] ? `${parts[last]} ${sentence}` : sentence;
      }
      return parts;
    });
}
