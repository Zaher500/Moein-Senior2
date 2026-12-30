import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { useAddedIds } from '../../shared/lib/useAddedIds';
import { useNow } from '../../shared/lib/useNow';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { usePlace } from '../../shared/lib/usePlace';
import { Button } from '../../shared/ui/Button';
import { Skeleton } from '../../shared/ui/Skeleton';
import type { Recording } from './api';
import { failedOnce, useRecordings } from './queries';
import { canDelete, isLate, isUnfinished, nameOf, stateOf, timeOf } from './recording';
import { recordingDeletes } from './recordingDeletes';
import { CARD_CLASS, PAGE_CLASS, RecordingMenu, Retry, StateText, type UPLOAD_AGAIN } from './RecordingFrame';
import { UploadRecording } from './UploadRecording';

/** /transcription: the upload, then every recording, newest first. The h1 is in the shell header. */
export function RecordingsPage() {
  const { t } = useTranslation();
  const query = useRecordings();
  const hidden = useSyncExternalStore(recordingDeletes.subscribe, recordingDeletes.getSnapshot);
  const list = query.data?.filter((recording) => !hidden.has(recording.job_id));
  const added = useAddedIds(list?.map((recording) => recording.job_id));
  const now = useNow(30_000, !!list?.some(isUnfinished));
  usePlace(!!list);
  const enter = useContentEnter(!!list);
  const upload = useRef<HTMLElement>(null);
  const page = useRef<HTMLDivElement>(null);

  const chooseAgain = () => {
    upload.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const input = upload.current?.querySelector<HTMLInputElement>('input[type=file]');
    input?.focus({ preventScroll: true });
    input?.click();
  };
  // "Upload it again" on the page of a recording. The browser opens the chooser only for a press on this page.
  const { state, pathname } = useLocation();
  const navigate = useNavigate();
  const asked = (state as Partial<typeof UPLOAD_AGAIN> | null)?.uploadAgain;
  useEffect(() => {
    if (!asked) return;
    // After the focus went to the title of the page.
    requestAnimationFrame(() => upload.current?.querySelector<HTMLInputElement>('input[type=file]')?.focus());
    void navigate(pathname, { replace: true, state: null });
  }, [asked, pathname, navigate]);

  /** The menu goes with its row: the focus moves to the row that takes its place, or to the page. */
  const focusNextTo = (jobId: string) => {
    const links = () => [...page.current!.querySelectorAll<HTMLElement>('[data-recording-link]')];
    const at = links().findIndex((link) => link.dataset.recordingLink === jobId);
    requestAnimationFrame(() => (links()[at] ?? links().at(-1) ?? document.querySelector<HTMLElement>('h1'))?.focus({ preventScroll: true }));
  };

  return (
    <div ref={page} className={PAGE_CLASS}>
      <UploadRecording area={upload} />
      {list?.length ? (
        <section aria-labelledby="recordings" data-glide="" className={cn(CARD_CLASS, enter)}>
          <h2 id="recordings" className="border-b border-outline-variant px-4 py-3.5 font-headline text-headline-sm text-on-surface sm:px-6">
            {t('recordings.list')}
          </h2>
          <ul className="divide-y divide-outline-variant">
            {list.map((recording) => (
              <RecordingRow
                key={recording.job_id}
                recording={recording}
                late={isLate(recording, now)}
                className={added.has(recording.job_id) ? 'item-enter' : undefined}
                onAgain={chooseAgain}
                onDeleted={() => focusNextTo(recording.job_id)}
              />
            ))}
          </ul>
        </section>
      ) : list ? (
        <p className={cn('py-8 text-center text-body-lg text-balance text-on-surface-variant', enter)}>{t('recordings.empty')}</p>
      ) : failedOnce(query) ? (
        <Retry text={t('recordings.loadError')} busy={query.isFetching} onRetry={() => void query.refetch()} />
      ) : (
        <div aria-busy="true" className={cn(CARD_CLASS, 'divide-y divide-outline-variant')}>
          <span role="status" className="sr-only">
            {t('recordings.loading')}
          </span>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-2.5 px-4 py-5 sm:px-6">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-4 w-1/4" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface RecordingRowProps {
  recording: Recording;
  late: boolean;
  className?: string;
  onAgain: () => void;
  onDeleted: () => void;
}

/** One recording. The whole row opens it: the link is stretched over it. */
function RecordingRow({ recording, late, className, onAgain, onDeleted }: RecordingRowProps) {
  const { t, i18n } = useTranslation();
  const name = nameOf(recording);
  const state = stateOf(recording);
  return (
    <li
      data-glide={recording.job_id}
      className={cn('group relative flex items-center gap-2 bg-surface py-4 ps-4 pe-2 transition-colors duration-(--motion-state) last:rounded-b-md hover:bg-surface-container-low has-[a:active]:bg-surface-container sm:ps-6 sm:pe-4', className)}
    >
      <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-2">
        <div className="min-w-0 basis-full md:flex-1 md:basis-0">
          <Link
            to={`/transcription/${recording.job_id}`}
            data-recording-link={recording.job_id}
            dir={dirOf(name)}
            className="block w-fit max-w-full text-align-match-parent text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) [overflow-wrap:anywhere] group-hover:text-primary focus-visible:outline-none after:absolute after:inset-0 group-last:after:rounded-b-md focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
          >
            {name}
          </Link>
          <p className="mt-0.5 text-body-sm text-on-surface-variant">{formatLongDate(new Date(timeOf(recording)).toISOString(), i18n.language)}</p>
          {late && <p className="mt-1 text-body-sm text-on-surface-variant">{t('recordings.late')}</p>}
        </div>
        <div aria-live="polite" className="md:w-60">
          <StateText key={state} state={state} />
        </div>
        {state === 'failed' && (
          <Button variant="tonal" size="sm" icon="upload" className="relative z-1" onClick={onAgain} aria-label={t('recordings.againLabel', { name })}>
            {t('recordings.again')}
          </Button>
        )}
      </div>
      {/* The same room without it, so the rows line up. */}
      <div className="z-1 size-10 shrink-0">{canDelete(recording) && <RecordingMenu jobId={recording.job_id} name={name} onStarted={onDeleted} />}</div>
    </li>
  );
}
