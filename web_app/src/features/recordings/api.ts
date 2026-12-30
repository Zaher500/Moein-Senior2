import { request, uploadWithProgress, type UploadOptions } from '../../shared/api/client';

// Speech-to-text service (stt_service/stt/views.py). Its paths have no /api.

/** One recording in the list. */
export interface Recording {
  job_id: string;
  /** With its ending. */
  original_file_name: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  summary_status: 'not_started' | 'queued' | 'processing' | 'completed' | 'failed';
  /** UTC, but it does not say so: timeOf(). */
  created_at: string;
}

/** What a page shows of one recording. The service sends more: its own errors, the raw text and a path on its disk. */
export interface RecordingTexts {
  transcript: string;
  /** Markdown. */
  summary: string;
}

const seg = encodeURIComponent;

/** Newest first. */
export const listRecordings = async (signal?: AbortSignal) => (await request<{ jobs: Recording[] }>('/stt/jobs/', { signal })).jobs;

/** Only what is shown is kept, so the rest cannot end up on a page. */
export async function getTexts(jobId: string, signal?: AbortSignal): Promise<RecordingTexts> {
  const { cleaned_transcript, summary } = await request<{ cleaned_transcript?: string | null; summary?: string | null }>(`/stt/stt-status/${seg(jobId)}/`, { signal });
  return { transcript: cleaned_transcript?.trim() ?? '', summary: summary?.trim() ?? '' };
}

/** 409: the service is still working on it. */
export const deleteRecording = (jobId: string) => request<unknown>(`/stt/jobs/${seg(jobId)}/`, { method: 'DELETE' });

export function uploadRecording(file: File, options: Pick<UploadOptions, 'signal' | 'onProgress' | 'onBodySent'>) {
  const form = new FormData();
  form.append('audio', file);
  return uploadWithProgress<{ job_id: string }>('/stt/upload/', form, options);
}
