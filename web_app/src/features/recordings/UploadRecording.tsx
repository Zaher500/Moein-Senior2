import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
import { isApiError, uploadRefusal } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { cn } from '../../shared/lib/cn';
import { createUploadProgress, type UploadProgress } from '../../shared/lib/uploadProgress';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { FileDrop } from '../../shared/ui/FileDrop';
import { useToast } from '../../shared/ui/Toast';
import { Leaving, UploadLine, useLeaving } from '../../shared/ui/UploadStatus';
import { getSession } from '../auth/session';
import { uploadRecording, type Recording } from './api';
import { ACCEPT, checkAudio, MAX_MB, REFUSED, toSend, type Said } from './audioFile';
import { listQuery } from './queries';
import { nameOf } from './recording';
import { CARD_CLASS } from './RecordingFrame';

interface Upload {
  controller: AbortController;
  bodySent: boolean;
  /** As the service names it. */
  name: string;
  /** What was in the list before. Undefined: not known, so nothing can be compared. */
  before: ReadonlySet<string> | undefined;
}

type Problem = { text: Said } | { unknown: Upload };

/** Chooses one recording, checks it and sends it. The page behind stays usable; leaving it asks first. */
export function UploadRecording({ area }: { area: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation();
  const say = ({ key, params }: Said) => t(key, params ?? {});
  const client = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<Said | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const upload = useRef<Upload | null>(null);
  const sending = progress !== null;

  // As for a lecture: the browser asks on reload and close, the page itself on its own links.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => sending && getSession() !== null && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!sending) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [sending]);
  // It ended while the page was asking: nothing is lost any more.
  useEffect(() => {
    if (!sending && blocker.state === 'blocked') blocker.reset();
  }, [sending, blocker]);
  useEffect(() => () => upload.current?.controller.abort(), []);

  const choose = (chosen: File | null) => {
    const wrong = chosen && checkAudio(chosen);
    setFile(wrong ? null : chosen);
    setFileError(wrong);
    setProblem(null);
  };

  const refreshList = () => client.invalidateQueries({ queryKey: queryKeys.recordings.list() });
  /** Is it in the list now? */
  const arrived = async ({ before, name }: Upload) => {
    const list = await client.fetchQuery({ ...listQuery, staleTime: 0, retry: false }).catch(() => undefined);
    return !!before && !!list?.some((recording) => !before.has(recording.job_id) && recording.original_file_name === name);
  };

  const send = async () => {
    if (!file) return setFileError((error) => error ?? { key: 'errors.lectureFileMissing' });
    const sent = toSend(file);
    const list = client.getQueryData<Recording[]>(queryKeys.recordings.list());
    const current: Upload = { controller: new AbortController(), bodySent: false, name: sent.name, before: list && new Set(list.map((recording) => recording.job_id)) };
    upload.current = current;
    const shown = createUploadProgress();
    setProblem(null);
    setProgress(shown);
    let failed: Problem | null = null;
    try {
      await uploadRecording(sent, {
        signal: current.controller.signal,
        onProgress: shown.onProgress,
        onBodySent: () => {
          current.bodySent = true;
          shown.onBodySent();
        },
      });
    } catch (error) {
      if (upload.current !== current) return; // stopped, or the page is gone
      failed = await whyNot(error, current);
    }
    if (upload.current !== current) return;
    if (!failed) {
      await Promise.all([shown.finish(), refreshList()]);
      if (upload.current !== current) return;
      setFile(null);
    }
    upload.current = null;
    setProgress(null);
    setProblem(failed);
  };

  /** Null: it is in the list after all. */
  const whyNot = async (error: unknown, current: Upload): Promise<Problem | null> => {
    if (!isApiError(error)) return { text: { key: 'recordings.upload.failed' } };
    const refusal = uploadRefusal(error);
    if (refusal) {
      const text = REFUSED[refusal];
      if (error.status < 500) setFile(null); // the same file would be refused again
      return { text };
    }
    // The service has it, but could not start: it is in the list, as failed.
    if ((error.body as { job_id?: unknown } | undefined)?.job_id) {
      await refreshList();
      return { text: { key: 'recordings.upload.notStarted' } };
    }
    if (current.bodySent && (error.status === 0 || error.status >= 500)) return (await arrived(current)) ? null : { unknown: current };
    return { text: { key: error.status === 0 ? 'recordings.upload.failed' : error.status === 413 ? 'errors.tooLarge' : 'recordings.upload.notTaken' } };
  };

  const stop = () => {
    const current = upload.current;
    upload.current = null;
    current?.controller.abort();
    setProgress(null);
    if (!current?.bodySent) return;
    void refreshList();
    toast.show({ message: t('recordings.upload.stopped') });
  };

  const lookAgain = async (unsure: Upload) => {
    setRefreshing(true);
    if (await arrived(unsure)) choose(null);
    setRefreshing(false);
  };

  const { shown, leaving } = useLeaving(progress);
  return (
    <section ref={area} data-glide="" aria-labelledby="upload-recording" className={cn(CARD_CLASS, 'flex scroll-mt-24 flex-col gap-4 p-4 sm:p-6')}>
      <h2 id="upload-recording" className="font-headline text-headline-sm text-on-surface">
        {t('recordings.upload.title')}
      </h2>
      <FileDrop
        label={t('recordings.upload.file')}
        hint={t('recordings.upload.hint', { max: MAX_MB })}
        accept={ACCEPT}
        file={file}
        onChoose={choose}
        onSeveral={() => setFileError({ key: 'errors.lectureOneFile' })}
        error={fileError && say(fileError)}
        disabled={sending}
      />
      {/* Opens and closes softly, so the list below does not jump. */}
      <div className={cn('grid transition-[grid-template-rows,margin] duration-(--motion-enter) ease-state', progress || problem ? 'grid-rows-[1fr]' : '-mt-4 grid-rows-[0fr]')}>
        <div className="grid min-h-0 content-start overflow-hidden *:col-start-1 *:row-start-1">
          {shown && (
            <Leaving leaving={leaving} className="pb-1">
              <UploadLine
                progress={shown}
                label={t('recordings.upload.progress', { name: file ? nameOf({ original_file_name: file.name }) : '' })}
                texts={{ sending: t('recordings.upload.sending'), checking: t('recordings.upload.saving'), done: t('recordings.upload.saved') }}
              />
            </Leaving>
          )}
          {problem && 'text' in problem && (
            <Banner tone="error" className="content-enter self-start">
              {say(problem.text)}
            </Banner>
          )}
          {problem && 'unknown' in problem && (
            <Banner
              tone="warning"
              className="content-enter self-start"
              action={
                <Button variant="secondary" size="sm" icon="refresh" loading={refreshing} onClick={() => void lookAgain(problem.unknown)}>
                  {t('recordings.upload.refresh')}
                </Button>
              }
            >
              {t('recordings.upload.unknown')}
            </Banner>
          )}
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-3">
        {sending && (
          <Button variant="secondary" onClick={stop}>
            {t('lectures.upload.stop')}
          </Button>
        )}
        <Button icon="upload" loading={sending} onClick={() => void send()}>
          {t('recordings.upload.submit')}
        </Button>
      </div>
      {blocker.state === 'blocked' && (
        <Dialog title={t('recordings.upload.leaveTitle')} onClose={() => blocker.reset()} alert>
          <p className="text-body-md text-on-surface-variant">{t('lectures.upload.leaveWarning')}</p>
          <DialogActions>
            <Button
              variant="danger"
              onClick={() => {
                stop();
                blocker.proceed();
              }}
            >
              {t('lectures.upload.leave')}
            </Button>
            <Button variant="secondary" onClick={() => blocker.reset()} data-autofocus>
              {t('lectures.upload.stay')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </section>
  );
}
