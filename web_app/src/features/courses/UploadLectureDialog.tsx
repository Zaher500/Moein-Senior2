import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { getSession } from '../auth/session';
import { isApiError } from '../../shared/api/errors';
import { describeError, describeFieldMessage, type ErrorText } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { Banner } from '../../shared/ui/Banner';
import { cn } from '../../shared/lib/cn';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { Icon } from '../../shared/ui/Icon';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import { TextField } from '../../shared/ui/TextField';
import { uploadLecture } from './api';
import { LECTURE_FILE_EXTENSIONS, LECTURE_NAME_MAX, MAX_LECTURE_FILE_BYTES } from './limits';
import { isAllowedLectureFile, sameName, splitFileName } from './names';

const MAX_MB = MAX_LECTURE_FILE_BYTES / (1024 * 1024);
const ONE_FILE: ErrorText = { key: 'errors.lectureOneFile' };
const nameFromFile = (file: File) => splitFileName(file.name).base.slice(0, LECTURE_NAME_MAX);

/**
 * idle      choosing the file and name
 * sending   the file is being sent (progress in %)
 * saving    the whole file was sent; waiting for the server's answer
 * unknown   no answer after the file was sent: it may or may not be saved
 */
type Phase = 'idle' | 'sending' | 'saving' | 'unknown';

interface UploadLectureDialogProps {
  courseId: string;
  /** Names already in the course: the same name is refused (ignoring case). */
  existingNames: readonly string[];
  onClose: () => void;
  /** `lectureId` is the new lecture's (undefined if the answer left it out). */
  onUploaded: (name: string, lectureId: string | undefined) => void;
  /** Cancelled after the file was sent: it may still be saved. */
  onCancelledAfterSend: (name: string) => void;
  /** Files dropped on the page: opens with the file chosen (more than one: says one at a time). */
  dropped?: readonly File[];
  /** Upload again in place of this failed lecture (its name): the name is filled in. */
  replacing?: string;
}

/**
 * Upload one lecture file. Checks type, emptiness and size before sending, shows progress, then
 * "saving" until the server answers. Cancel (or Escape) aborts the upload. When the outcome is
 * unknown (no answer after the file was sent) the list is refreshed and the student is asked to
 * check it before trying again. Leaving the page during an upload asks first.
 */
export function UploadLectureDialog({
  courseId,
  existingNames,
  onClose,
  onUploaded,
  onCancelledAfterSend,
  dropped,
  replacing,
}: UploadLectureDialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const fileId = useId();

  const droppedFile = dropped?.length === 1 ? dropped[0] : null;
  const [file, setFile] = useState<File | null>(droppedFile);
  const [name, setName] = useState(() => replacing ?? (droppedFile ? nameFromFile(droppedFile) : ''));
  const [nameEdited, setNameEdited] = useState(replacing !== undefined);
  const [fileError, setFileError] = useState<ErrorText | null>(dropped && dropped.length > 1 ? ONE_FILE : null);
  const [dragOver, setDragOver] = useState(false);
  const [nameError, setNameError] = useState<ErrorText | null>(null);
  const [formError, setFormError] = useState<ErrorText | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [percent, setPercent] = useState(0);
  const upload = useRef<{ controller: AbortController; bodySent: boolean; name: string } | null>(null);

  const active = phase === 'sending' || phase === 'saving';

  // Leaving during an upload: the browser asks on reload/close; in-app navigation asks here.
  // Not when the session ended (the redirect to /login must go through).
  const blocker = useBlocker(({ currentLocation, nextLocation }) => active && getSession() !== null && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [active]);
  // Closing the dialog any other way (session end, navigation) aborts the upload.
  useEffect(() => () => upload.current?.controller.abort(), []);

  const chooseFile = (chosen: File | null) => {
    setFile(chosen);
    setFileError(null);
    setFormError(null);
    if (chosen && !nameEdited) {
      setName(nameFromFile(chosen));
      setNameError(null);
    }
  };

  /** Dropped on the zone: one file only; checked on Upload like a chosen one. */
  const dropFiles = (files: FileList) => {
    setDragOver(false);
    if (active) return;
    if (files.length > 1) setFileError(ONE_FILE);
    else if (files[0]) chooseFile(files[0]);
  };

  const validate = (value: string): { file: ErrorText | null; name: ErrorText | null } => {
    let fileProblem: ErrorText | null = null;
    if (!file) fileProblem = { key: 'errors.lectureFileMissing' };
    else if (!isAllowedLectureFile(file.name)) fileProblem = { key: 'errors.lectureFileType' };
    else if (file.size === 0) fileProblem = { key: 'errors.lectureFileEmpty' };
    else if (file.size > MAX_LECTURE_FILE_BYTES) fileProblem = { key: 'errors.lectureFileTooLarge', params: { max: MAX_MB } };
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
    if (problems.file || problems.name || !file) return;

    const current = { controller: new AbortController(), bodySent: false, name: value };
    upload.current = current;
    setPercent(0);
    setPhase('sending');
    try {
      const saved = await uploadLecture(
        courseId,
        { lectureName: value, file },
        {
          signal: current.controller.signal,
          onProgress: (loaded, total) => setPercent(total > 0 ? (loaded / total) * 100 : 0),
          onBodySent: () => {
            current.bodySent = true;
            setPhase('saving');
          },
        },
      );
      upload.current = null;
      // Stay open until the list shows the new lecture.
      await queryClient.invalidateQueries({ queryKey: queryKeys.courses.all });
      onUploaded(value, saved.lecture?.lecture_id);
    } catch (error) {
      if (upload.current !== current) return; // cancelled: handled by cancel()
      upload.current = null;
      const noAnswer = isApiError(error) && (error.status === 0 || error.status >= 500);
      if (current.bodySent && noAnswer) {
        setPhase('unknown');
        void queryClient.invalidateQueries({ queryKey: queryKeys.courses.all });
        return;
      }
      setPhase('idle');
      const nameMessage = isApiError(error) ? error.fieldErrors.lecture_name?.[0] : undefined;
      if (nameMessage) setNameError(describeFieldMessage(nameMessage));
      else if (isApiError(error) && error.status === 400) setFileError(describeError(error));
      else setFormError(describeError(error));
    }
  };

  /** Stops a running upload. If the file was already sent, the server may still save it: say so and refresh. */
  const abortUpload = () => {
    const current = upload.current;
    upload.current = null;
    if (!current) return;
    current.controller.abort();
    if (current.bodySent) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.courses.all });
      onCancelledAfterSend(current.name);
    }
  };

  /** Cancel, Escape or ×. */
  const cancel = () => {
    abortUpload();
    if (blocker.state === 'blocked') blocker.reset();
    onClose();
  };

  /** "Leave" in the warning shown when navigation was blocked during an upload. */
  const leaveAnyway = () => {
    abortUpload();
    if (blocker.state === 'blocked') blocker.proceed();
  };

  const hintId = `${fileId}-hint`;
  const errorId = `${fileId}-error`;
  const chosenId = `${fileId}-chosen`;
  const replaceId = `${fileId}-replace`;
  const fileDescribedBy = [file ? chosenId : null, fileError ? errorId : null, hintId].filter(Boolean).join(' ');
  // Upload again (a failed or late lecture) has its own title.
  const title = t(replacing === undefined ? 'lectures.upload.title' : 'lectures.replace.action');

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
    <Dialog title={title} onClose={cancel} describedBy={replacing === undefined ? undefined : replaceId} wide>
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
        {formError && <Banner tone="error">{errorText(formError)}</Banner>}
        {replacing !== undefined && (
          <p id={replaceId} className="text-body-md text-on-surface">
            {t('lectures.replace.body')}
          </p>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={fileId} className="text-label-md text-on-surface">
            {t('lectures.upload.file')}
          </label>
          {/* A drop zone around the visually hidden input (the native button would say "Choose File"
              in the browser's language). Its words are hidden from the input's name, which is "Lecture
              file"; the chosen file is its description. */}
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(!active);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              dropFiles(e.dataTransfer.files);
            }}
            className={cn(
              'focus-ring-within flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed border-primary p-6 text-center transition-colors duration-(--motion-state) *:pointer-events-none has-disabled:cursor-not-allowed has-disabled:opacity-60',
              dragOver
                ? 'border-solid bg-primary-container text-on-primary-container ring-2 ring-primary'
                : 'bg-surface-container-low text-on-surface hover:bg-surface-container',
            )}
          >
            <input
              id={fileId}
              type="file"
              accept={LECTURE_FILE_EXTENSIONS.join(',')}
              disabled={active}
              aria-invalid={fileError ? true : undefined}
              aria-describedby={fileDescribedBy}
              onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
              data-autofocus
              className="sr-only"
            />
            <Icon name="upload" size={30} className={dragOver ? undefined : 'text-primary'} />
            <span aria-hidden="true" className="text-label-lg">
              {t(dragOver ? 'lectures.upload.dropHere' : 'lectures.upload.drop')}
            </span>
            {file && (
              <span id={chosenId} aria-hidden="true" className="text-body-md font-medium [overflow-wrap:anywhere]">
                <bdi>{file.name}</bdi>
              </span>
            )}
          </label>
          {fileError && (
            <p id={errorId} className="text-body-sm text-error">
              {errorText(fileError)}
            </p>
          )}
          <p id={hintId} className="text-body-sm text-on-surface-variant">
            {t('lectures.upload.fileHint', { max: MAX_MB })}
          </p>
        </div>

        <TextField
          label={t('lectures.upload.name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameEdited(true);
            setNameError(null);
          }}
          maxLength={LECTURE_NAME_MAX}
          required
          autoComplete="off"
          readOnly={active}
          error={nameError ? errorText(nameError) : undefined}
        />

        {active && (
          <div className="flex flex-col gap-2">
            <ProgressBar value={phase === 'sending' ? percent : undefined} label={t('lectures.upload.progressLabel', { name: name.trim() })} />
            {/* Only the phase is announced; the percentage is on the progress bar (not read out on every step). */}
            <p className="flex justify-between gap-3 text-body-sm text-on-surface-variant">
              <span aria-live="polite">{t(phase === 'sending' ? 'lectures.upload.sending' : 'lectures.upload.saving')}</span>
              {phase === 'sending' && (
                <span aria-hidden="true" className="tabular-nums">
                  {Math.round(percent)}%
                </span>
              )}
            </p>
          </div>
        )}

        <DialogActions>
          <Button variant="secondary" onClick={cancel}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="upload" loading={active}>
            {t('lectures.upload.submit')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
