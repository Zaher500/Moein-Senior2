// The speech-to-text service in memory for one student, as stt_service/stt answers (views.py, mongo_store.py): for the
// unit tests (msw), the browser tests (e2e/recordingSupport.ts) and the preview. No app code here, so all can import it.

export interface ServerRecording {
  job_id: string;
  original_file_name: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  summary_status: 'not_started' | 'queued' | 'processing' | 'completed' | 'failed';
  /** UTC without saying so, as the real one. */
  created_at: string;
  cleaned_transcript: string | null;
  summary: string | null;
}
export interface RecordingReply {
  status: number;
  body: unknown;
}

/** What must never be on a page. */
export const SECRETS = { raw_transcript: 'RAW-TRANSCRIPT', error_message: 'ERROR-MESSAGE', summary_error_message: 'SUMMARY-ERROR', local_file_path: 'C:\\media\\LOCAL-PATH.mp3' };

export const recordingId = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** As pymongo gives a time back: without a Z. */
export const naive = (time: number) => new Date(time).toISOString().replace('Z', '000');

export const TRANSCRIPT = [
  'أهلاً بكم في محاضرة اليوم. سنتحدث عن هندسة المتطلبات، ولماذا يبدأ بها كل مشروع برمجي ناجح.',
  'المتطلبات نوعان: وظيفية تصف ما يفعله النظام، وغير وظيفية تصف جودة أدائه، مثل زمن الاستجابة والأمان.',
  'قبل كتابة أي متطلب نسأل: من هم أصحاب المصلحة؟ المستخدمون والعميل وفريق التطوير. لكل منهم حاجات مختلفة.',
].join('\n\n');
export const SUMMARY = '## أنواع المتطلبات\n\n- **وظيفية**: ما يفعله النظام\n- **غير وظيفية**: جودة أدائه\n\n## أصحاب المصلحة\n\nالمستخدمون والعميل وفريق التطوير.';

export function recordingServer() {
  const server = {
    /** Newest first. */
    list: [] as ServerRecording[],
    /** Files that arrived: their names. */
    uploads: [] as string[],
    /** The queue is down: an upload leaves a failed recording. */
    queueDown: false,
    add(n: number, over: Partial<ServerRecording> & { minutesAgo?: number } = {}) {
      const { minutesAgo = 60 * 24 * n, ...rest } = over;
      const status = rest.status ?? 'completed';
      const recording: ServerRecording = {
        job_id: recordingId(n),
        original_file_name: `lecture-${n}.mp3`,
        status,
        summary_status: status === 'completed' ? 'completed' : 'not_started',
        created_at: naive(Date.now() - minutesAgo * 60_000),
        cleaned_transcript: status === 'completed' ? TRANSCRIPT : null,
        summary: null,
        ...rest,
      };
      if (recording.summary_status === 'completed') recording.summary ??= SUMMARY;
      server.list.push(recording);
      server.list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return recording;
    },
    /** One step further, as the two workers do it. */
    step(recording: ServerRecording, to: 'processing' | 'transcribed' | 'summarized' | 'failed' | 'summaryFailed') {
      if (to === 'processing') recording.status = 'processing';
      if (to === 'failed') recording.status = 'failed';
      if (to === 'transcribed') Object.assign(recording, { status: 'completed', cleaned_transcript: TRANSCRIPT, summary_status: 'processing' });
      if (to === 'summarized') Object.assign(recording, { summary_status: 'completed', summary: SUMMARY });
      if (to === 'summaryFailed') recording.summary_status = 'failed';
    },
    upload(name: string): RecordingReply {
      server.uploads.push(name);
      const recording = server.add(1000 + server.uploads.length, { original_file_name: name, status: server.queueDown ? 'failed' : 'queued', minutesAgo: 0 });
      const { job_id } = recording;
      if (server.queueDown) return { status: 503, body: { error: 'Failed to queue transcription job.', job_id, status: 'failed' } };
      return { status: 202, body: { message: 'Audio uploaded successfully', job_id, user_id: 'u', student_id: 's' } };
    },
    handle(method: string, path: string): RecordingReply | null {
      if (method === 'GET' && path === '/stt/jobs/') {
        return { status: 200, body: { jobs: server.list.map(({ job_id, original_file_name, status, summary_status, created_at }) => ({ job_id, original_file_name, status, summary_status, created_at })) } };
      }
      const [, action, id] = path.match(/^\/stt\/(stt-status|jobs)\/([^/]+)\/$/) ?? [];
      if (!id) return null;
      const recording = server.list.find((other) => other.job_id === id);
      if (!recording) return { status: 404, body: { error: 'Job not found' } };
      if (method === 'GET') return { status: 200, body: { ...recording, ...SECRETS, deletion_pending: false } };
      if (method !== 'DELETE' || action !== 'jobs') return null;
      const { status, summary_status: summary } = recording;
      const allowed = (status === 'completed' && ['completed', 'failed'].includes(summary)) || (status === 'failed' && ['not_started', 'failed', 'completed'].includes(summary));
      if (!allowed) return { status: 409, body: { error: 'Job cannot be deleted in its current state' } };
      server.list = server.list.filter((other) => other !== recording);
      return { status: 200, body: { message: 'Transcription deleted successfully' } };
    },
  };
  return server;
}
export type RecordingServer = ReturnType<typeof recordingServer>;

/** The name of the file in a multipart body. */
export const fileNameIn = (body: string) => /filename="([^"]*)"/.exec(body)?.[1] ?? '';
