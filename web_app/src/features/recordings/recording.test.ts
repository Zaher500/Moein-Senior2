import { afterEach, expect, it, vi } from 'vitest';
import type { Recording } from './api';
import { checkAudio, MAX_MB, toSend } from './audioFile';
import { canDelete, checkDelay, isLate, nameOf, paragraphsOf, stateOf, timeOf } from './recording';

afterEach(() => vi.unstubAllEnvs());

const NOW = Date.UTC(2026, 11, 30, 12);
const recording = (status: Recording['status'], summary_status: Recording['summary_status'] = 'not_started', minutes = 0): Recording => ({ job_id: 'a', original_file_name: 'a.mp3', status, summary_status, created_at: new Date(NOW - minutes * 60_000).toISOString().replace('Z', '') });

it('every pair of states has one word, and only what the service accepts can be deleted', () => {
  const all = (['queued', 'processing', 'completed', 'failed'] as const).flatMap((status) =>
    (['not_started', 'queued', 'processing', 'completed', 'failed'] as const).map((summary) => [status, summary, stateOf(recording(status, summary)), canDelete(recording(status, summary))] as const),
  );
  expect(all.filter(([status]) => status === 'completed').map(([, summary, state, can]) => [summary, state, can])).toEqual([
    ['not_started', 'summarizing', false],
    ['queued', 'summarizing', false],
    ['processing', 'summarizing', false],
    ['completed', 'ready', true],
    ['failed', 'noSummary', true],
  ]);
  expect(all.filter(([status]) => status === 'failed').map(([, , state, can]) => [state, can])).toEqual([['failed', true], ['failed', false], ['failed', false], ['failed', true], ['failed', true]]);
  expect(all.filter(([status, , , can]) => can && status !== 'completed' && status !== 'failed')).toEqual([]);
  expect([stateOf(recording('queued')), stateOf(recording('processing'))]).toEqual(['waiting', 'transcribing']);
});

it('a time without a zone is UTC, wherever the student is', () => {
  vi.stubEnv('TZ', 'Asia/Damascus');
  expect(timeOf({ created_at: '2026-12-30T21:30:00.123000' })).toBe(Date.UTC(2026, 11, 30, 21, 30, 0, 123));
  expect(timeOf({ created_at: '2026-12-30T21:30:00Z' })).toBe(Date.UTC(2026, 11, 30, 21, 30));
  expect(timeOf({ created_at: '2026-12-30T21:30:00+03:00' })).toBe(Date.UTC(2026, 11, 30, 18, 30));
});

it('a name is shown without its ending', () => {
  expect(['محاضرة 1.mp3', 'a.b.WAV', 'no ending', '.mp3', 'v1. intro'].map((original_file_name) => nameOf({ original_file_name }))).toEqual(['محاضرة 1', 'a.b', 'no ending', '.mp3', 'v1. intro']);
});

it('looks every 10 s, later 20 s, then 60 s, by the newest unfinished one; never when all are finished', () => {
  const after = (...minutes: number[]) => checkDelay(minutes.map((m) => recording('processing', 'not_started', m)), NOW);
  expect([after(0), after(5), after(20), after(90), after(20, 1)]).toEqual([10_000, 20_000, 60_000, 60_000, 10_000]);
  expect(checkDelay([recording('completed', 'processing', 1)], NOW)).toBe(10_000);
  expect(checkDelay([recording('completed', 'completed'), recording('completed', 'failed'), recording('failed')], NOW)).toBe(false);
  expect(checkDelay(undefined, NOW)).toBe(false);
});

it('late after 30 minutes, and only while unfinished', () => {
  expect([recording('processing', 'not_started', 29), recording('processing', 'not_started', 30), recording('completed', 'completed', 90)].map((one) => isLate(one, NOW))).toEqual([false, true, false]);
});

it('a transcript in one piece is cut between sentences, and nothing is lost', () => {
  const sentence = 'هذه جملة من المحاضرة عن هندسة المتطلبات وأنواعها المختلفة.';
  const long = Array(60).fill(sentence).join(' ');
  const parts = paragraphsOf(long);
  expect(parts.length).toBeGreaterThan(5);
  expect(parts.every((part) => part.endsWith('.') && part.length < 500)).toBe(true);
  expect(parts.join(' ')).toBe(long);
  expect(paragraphsOf('أ\n\n ب \nج\n')).toEqual(['أ', 'ب', 'ج']);
});

it('files: the types the gateway takes, not empty, up to 100 MB; .opus goes as .ogg with the same content', async () => {
  const file = (name: string, size = 3) => Object.defineProperty(new File(['abc'], name), 'size', { value: size });
  expect(['a.mp3', 'a.WAV', 'a.m4a', 'a.ogg', 'a.opus', 'a.webm', 'a.flac'].map((name) => checkAudio(file(name)))).toEqual(Array(7).fill(null));
  expect([checkAudio(file('a.pdf')), checkAudio(file('mp3')), checkAudio(file('a.mp3', 0)), checkAudio(file('a.mp3', MAX_MB * 1024 * 1024)), checkAudio(file('a.mp3', MAX_MB * 1024 * 1024 + 1))].map((problem) => problem?.key)).toEqual([
    'recordings.upload.wrongType',
    'recordings.upload.wrongType',
    'errors.lectureFileEmpty',
    undefined,
    'errors.lectureFileTooLarge',
  ]);
  const opus = new File(['OggS…'], 'درس.OPUS');
  expect([toSend(opus).name, toSend(opus).size, toSend(opus).type]).toEqual(['درس.ogg', opus.size, 'audio/ogg']);
  const mp3 = file('a.mp3');
  expect(toSend(mp3)).toBe(mp3);
});
