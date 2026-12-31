import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { getSession } from '../auth/session';
import { canSendAgain, isApiError, uploadRefusal, type ApiError, type UploadRefusal } from '../../shared/api/errors';
import { describeError, describeFieldMessage, type ErrorText } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { cn } from '../../shared/lib/cn';
import { forgetKept, useKept } from '../../shared/lib/kept';
import { createUploadProgress, useUpload, type UploadProgress } from '../../shared/lib/uploadProgress';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { FileDrop } from '../../shared/ui/FileDrop';
import { TextField } from '../../shared/ui/TextField';
import { useToast } from '../../shared/ui/Toast';
import { Leaving, showUploadToast, UploadLine, useLeaving } from '../../shared/ui/UploadStatus';
import { uploadLecture } from './api';
import { LECTURE_FILE_EXTENSIONS, LECTURE_NAME_MAX, MAX_LECTURE_FILE_BYTES } from './limits';
import { isAllowedLectureFile, oldOfficeFile, sameName, splitFileName } from './names';

const MAX_MB = MAX_LECTURE_FILE_BYTES / (1024 * 1024);
const ONE_FILE: ErrorText = { key: 'errors.lectureOneFile' };
/** Refused for the file itself, by Course or by the gateway: the same one would be refused again. */
const FILE_REFUSED = [400, 413, 415, 422];
/** What the gateway said about the file. */
const REFUSALS: Partial<Record<UploadRefusal, ErrorText>> = {
  broken: { key: 'errors.fileBroken' },
  empty: { key: 'errors.lectureFileEmpty' },
  size: { key: 'errors.lectureFileTooLarge', params: { max: MAX_MB } },
  content: { key: 'errors.fileContent' },
  unsafe: { key: 'errors.fileUnsafe' },
  refused: { key: 'errors.fileRefused' },
  scanSlow: { key: 'errors.fileScanSlow' },
  scanOff: { key: 'errors.fileScanOff' },
  notTaken: { key: 'errors.fileNotTaken' },
};
const reasonOf = (error: ApiError, refusal: UploadRefusal | null) => (refusal && REFUSALS[refusal]) ?? describeError(error);
/** The check of the file can take more than a minute: said after this long. */
const SLOW_AFTER_MS = 4_000;
function checkFile(file: File): ErrorText | null {
  if (!isAllowedLectureFile(file.name)) return { key: `errors.${oldOfficeFile(file.name) ?? 'lectureFileType'}` };
  if (file.size === 0) return { key: 'errors.lectureFileEmpty' };
  return file.size > MAX_LECTURE_FILE_BYTES ? { key: 'errors.lectureFileTooLarge', params: { max: MAX_MB } } : null;
}
const nameFromFile = (file: File) => splitFileName(file.name).base.slice(0, LECTURE_NAME_MAX);

/**
 * idle      choosing the file and name
 * sending   on its way: the file is sent, then the server checks it (for viruses too, when that is on) and
 *           saves it (`UploadProgress` knows how far it is)
 * done      saved: a check mark, for a moment
 * unknown   no answer after the file was sent: it may or may not be saved
 */
type Phase = 'idle' | 'sending' | 'done' | 'unknown';

/** What the upload dialog was opened for. */
export interface UploadRequest {
  /** Files dropped on the page: opens with the file chosen (more than one: says one at a time). */
  dropped?: readonly File[];
}

interface UploadLectureDialogProps {
  /** Another object each time it is asked for: a dialog that was closed while it sends is shown again. */
  request: UploadRequest;
  courseId: string;
  /** Names already in the course: the same name is refused (ignoring case). */
  existingNames: readonly string[];
  onClose: () => void;
  /** `lectureId` is the new lecture's (undefined if the answer left it out). `open`: the dialog was in sight. */
  onUploaded: (name: string, lectureId: string | undefined, open: boolean) => void;
  /** Stopped after the file was sent: it may still be saved. */
  onCancelledAfterSend: (name: string) => void;
  /** Upload again in place of this failed lecture (its name): the name is filled in. */
  replacing?: string;
  /** Sends the file in another way, and loads the lists again after it (the admin panel). */
  send?: (...args: Parameters<typeof uploadLecture>) => Promise<{ lecture?: { lecture_id: string } }>;
  refresh?: () => Promise<unknown>;
}

/**
 * Upload one lecture file. Checks type, emptiness and size before sending, shows progress, then
 * that it is being checked until the server answers. Closing it meanwhile stops nothing: a toast follows the upload and
 * brings the dialog back; only "Stop" stops it. When the outcome is unknown (no answer after the file
 * was sent) the list is refreshed and the student is asked to check it before trying again. Leaving the
 * page during an upload asks first.
 */
export function UploadLectureDialog({
  courseId,
  existingNames,
  onClose,
  onUploaded,
  onCancelledAfterSend,
  request,
  replacing,
  send = uploadLecture,
  refresh,
}: UploadLectureDialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const replaceId = useId();
  const loadLists = refresh ?? (() => queryClient.invalidateQueries({ queryKey: queryKeys.courses.all }));

  const toast = useToast();

  const [{ dropped }] = useState(request);
  const droppedFile = dropped?.length === 1 ? dropped[0] : undefined;
  const droppedError = droppedFile ? checkFile(droppedFile) : null;
  const kept = `upload:${replacing ?? ''}:`;
  const [file, setFile] = useKept<File | null>(`${kept}file`, droppedFile && !droppedError ? droppedFile : null, !!dropped);
  const [name, setName] = useKept(`${kept}name`, () => replacing ?? (droppedFile && !droppedError ? nameFromFile(droppedFile) : ''), !!dropped);
  const [nameEdited, setNameEdited] = useKept(`${kept}edited`, replacing !== undefined, !!dropped);
  const [fileError, setFileError] = useState<ErrorText | null>(dropped && dropped.length > 1 ? ONE_FILE : droppedError);
  const [nameError, setNameError] = useState<ErrorText | null>(null);
  const [formError, setFormError] = useState<ErrorText | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  /** The same file can be sent again. */
  const [again, setAgain] = useState(false);
  const upload = useRef<{ controller: AbortController; bodySent: boolean; name: string } | null>(null);

  const active = phase === 'sending';
  /** Ends the moment of the check mark. */
  const goOn = useRef(() => {});
  /** Closed while it sends. */
  const [closedFor, setClosedFor] = useState<UploadRequest | null>(null);
  const hideToast = useRef(() => {});

  // Leaving during an upload: the browser asks on reload/close; in-app navigation asks here.
  // Not when the session ended (the redirect to /login must go through).
  const blocker = useBlocker(({ currentLocation, nextLocation }) => active && getSession() !== null && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [active]);
  // Leaving the page (session end, navigation) aborts the upload.
  useEffect(
    () => () => {
      upload.current?.controller.abort();
      hideToast.current();
    },
    [],
  );
  const open = closedFor !== request || blocker.state === 'blocked';
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = open;
    if (open) hideToast.current();
  }, [open]);
  const show = () => setClosedFor(null);

  const chooseFile = (chosen: File | null) => {
    // One that will be refused does not stay: another one is asked for.
    const problem = chosen && checkFile(chosen);
    setFile(problem ? null : chosen);
    setFileError(problem);
    setFormError(null);
    setAgain(false);
    // The name that came from the file goes with it.
    if (!nameEdited) {
      setName(chosen && !problem ? nameFromFile(chosen) : '');
      setNameError(null);
    }
  };

  const validate = (value: string): { file: ErrorText | null; name: ErrorText | null } => {
    const fileProblem: ErrorText | null = file ? null : (fileError ?? { key: 'errors.lectureFileMissing' });
    let nameProblem: ErrorText | null = null;
    if (!value) nameProblem = { key: 'errors.required' };
    else if (value.length > LECTURE_NAME_MAX) nameProblem = { key: 'errors.tooLong', params: { max: LECTURE_NAME_MAX } };
    else if (existingNames.some((other) => sameName(other, value))) nameProblem = { key: 'errors.lectureNameTaken' };
    return { file: fileProblem, name: nameProblem };
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    const problems = validate(value);
    setFileError(problems.file);
    setNameError(problems.name);
    setFormError(null);
    setAgain(false);
    if (problems.file || problems.name || !file) return;

    const current = { controller: new AbortController(), bodySent: false, name: value };
    upload.current = current;
    const shown = createUploadProgress();
    setProgress(shown);
    setPhase('sending');
    try {
      const saved = await send(
        courseId,
        { lectureName: value, file },
        {
          signal: current.controller.signal,
          onProgress: shown.onProgress,
          onBodySent: () => {
            current.bodySent = true;
            shown.onBodySent();
          },
        },
      );
      upload.current = null;
      setPhase('done');
      forgetKept(kept);
      const listed = loadLists();
      if (isOpen.current) await Promise.race([shown.finish(), new Promise<void>((resolve) => (goOn.current = resolve))]);
      // Stay open until the list shows the new lecture.
      await listed;
      hideToast.current();
      onUploaded(value, saved.lecture?.lecture_id, isOpen.current);
    } catch (error) {
      if (isOpen.current) await shown.settled();
      if (upload.current !== current) return; // stopped: handled by stop()
      upload.current = null;
      const refusal = isApiError(error) ? uploadRefusal(error) : null;
      const unknown = !refusal && current.bodySent && isApiError(error) && (error.status === 0 || error.status >= 500);
      if (!isOpen.current) {
        hideToast.current();
        toast.show({ tone: 'error', message: `${t(unknown ? 'lectures.upload.unknown' : 'lectures.upload.failed', { name: value })}${refusal && isApiError(error) ? ` ${errorText(reasonOf(error, refusal))}` : ''}`, action: { label: t('lectures.upload.show'), onClick: show } });
      }
      if (unknown) {
        setPhase('unknown');
        void loadLists();
        return;
      }
      setPhase('idle');
      setProgress(null);
      const nameMessage = isApiError(error) ? error.fieldErrors.lecture_name?.[0] : undefined;
      if (nameMessage) setNameError(describeFieldMessage(nameMessage));
      else if (isApiError(error) && (refusal ? !canSendAgain(refusal) : FILE_REFUSED.includes(error.status))) {
        chooseFile(null);
        setFormError(reasonOf(error, refusal));
      } else {
        setFormError(isApiError(error) ? reasonOf(error, refusal) : describeError(error));
        setAgain(!!refusal);
      }
    }
  };

  /** Stops a running upload. If the file was already sent, the server may still save it: say so and refresh. */
  const abortUpload = () => {
    const current = upload.current;
    upload.current = null;
    if (!current) return;
    current.controller.abort();
    if (current.bodySent) {
      void loadLists();
      onCancelledAfterSend(current.name);
    }
  };

  /** ×, Escape, outside, Back or pulled down: what runs goes on. */
  const closeOnly = () => {
    if (blocker.state === 'blocked') blocker.reset();
    if (phase === 'done') return goOn.current();
    if (!active || !progress) return onClose();
    setClosedFor(request);
    const named = { name: name.trim() };
    hideToast.current = showUploadToast(toast, progress, { sending: t('lectures.upload.running', named), checking: t('lectures.upload.checking', named) }, { label: t('lectures.upload.show'), onClick: show });
  };

  /** The button: "Cancel", or "Stop" while it sends. */
  const stop = () => {
    abortUpload();
    if (!active) forgetKept(kept);
    if (blocker.state === 'blocked') blocker.reset();
    onClose();
  };

  /** "Leave" in the warning shown when navigation was blocked during an upload. */
  const leaveAnyway = () => {
    abortUpload();
    if (blocker.state === 'blocked') blocker.proceed();
  };

  // Upload again (a failed or late lecture) has its own title.
  const busy = active || phase === 'done';
  const title = t(replacing === undefined ? 'lectures.upload.title' : 'lectures.replace.action');

  if (!open) return null;

  if (phase === 'unknown') {
    return (
      <Dialog title={title} onClose={onClose}>
        <div className="flex flex-col gap-4">
          <Banner tone="warning">{t('lectures.upload.unknown', { name: name.trim() })}</Banner>
          <DialogActions>
            <Button onClick={onClose} data-autofocus>
              {t('common.close')}
            </Button>
          </DialogActions>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={title} onClose={closeOnly} describedBy={replacing === undefined ? undefined : replaceId} wide>
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
        {blocker.state === 'blocked' && (
          <Banner
            tone="warning"
            action={
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="secondary" onClick={() => blocker.reset()}>
                  {t('lectures.upload.stay')}
                </Button>
                <Button size="sm" variant="danger" onClick={leaveAnyway}>
                  {t('lectures.upload.leave')}
                </Button>
              </div>
            }
          >
            {t('lectures.upload.leaveWarning')}
          </Banner>
        )}
        {replacing !== undefined && (
          <p id={replaceId} className="text-body-md text-on-surface">
            {t('lectures.replace.body')}
          </p>
        )}

        <FileDrop
          label={t('lectures.upload.file')}
          hint={t('lectures.upload.fileHint', { max: MAX_MB })}
          accept={LECTURE_FILE_EXTENSIONS.join(',')}
          file={file}
          onChoose={chooseFile}
          onSeveral={() => setFileError(ONE_FILE)}
          error={fileError && errorText(fileError)}
          disabled={busy}
        />

        <TextField
          label={t('lectures.upload.name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameEdited(e.target.value !== '' || replacing !== undefined);
            setNameError(null);
          }}
          maxLength={LECTURE_NAME_MAX}
          required
          autoComplete="off"
          readOnly={busy}
          error={nameError ? errorText(nameError) : undefined}
        />

        <Outcome progress={progress} name={name.trim()} problem={formError && errorText(formError)} />

        <DialogActions>
          <Button variant="secondary" disabled={phase === 'done'} onClick={stop}>
            {t(busy ? 'lectures.upload.stop' : 'common.cancel')}
          </Button>
          <Button type="submit" icon="upload" loading={busy}>
            {t(again ? 'common.retry' : 'lectures.upload.submit')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * How the upload goes and how it ended, in one place above the buttons. It opens once, softly, and then keeps
 * its height, so the window does not move when the bar makes way for a message.
 */
function Outcome({ progress, name, problem }: { progress: UploadProgress | null; name: string; problem: string | null }) {
  const { t } = useTranslation();
  const { shown, leaving } = useLeaving(progress);
  const [used, setUsed] = useState(false);
  if ((progress || problem) && !used) setUsed(true);
  const box = useRef<HTMLDivElement>(null);
  const inSight = () => box.current?.scrollIntoView?.({ block: 'nearest' });
  useEffect(() => {
    if (problem) inSight();
  }, [problem]);
  return (
    <div
      ref={box}
      onTransitionEnd={(event) => event.target === box.current && inSight()}
      className={cn('grid scroll-mb-24 transition-[grid-template-rows,margin] duration-(--motion-enter) ease-state', used ? 'grid-rows-[1fr]' : '-mt-4 grid-rows-[0fr]')}
    >
      <div className="grid min-h-0 content-start overflow-hidden *:col-start-1 *:row-start-1">
        {used && <div className="h-24 sm:h-18" />}
        {shown && (
          <Leaving leaving={leaving}>
            <UploadLine
              progress={shown}
              label={t('lectures.upload.progressLabel', { name })}
              texts={{ sending: t('lectures.upload.sending'), checking: t('lectures.upload.saving'), done: t('lectures.upload.saved') }}
            />
            <SlowCheck progress={shown} />
          </Leaving>
        )}
        {problem && (
          <Banner tone="error" className={cn('self-start', leaving ? 'content-enter-after' : 'content-enter')}>
            {problem}
          </Banner>
        )}
      </div>
    </div>
  );
}

function SlowCheck({ progress }: { progress: UploadProgress }) {
  const { t } = useTranslation();
  const checking = useUpload(progress).stage === 'checking';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(setSlow, SLOW_AFTER_MS, true);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [checking]);
  return (
    <p role="status" className="mt-2 text-body-sm text-on-surface-variant">
      {slow && <span className="content-enter">{t('lectures.upload.slow')}</span>}
    </p>
  );
}
