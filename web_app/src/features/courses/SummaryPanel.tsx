import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { Banner } from '../../shared/ui/Banner';
import { cn } from '../../shared/lib/cn';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { exportSummary, getLectureSummary, type LectureStatus, type SummaryExportFormat } from './api';
import { downloadName, saveBlob } from './lectureFiles';
import type { RowStatus } from './LectureStatusChip';
import { setLectureStatus } from './queries';
import { SummaryProgress, type ProgressStatus } from './SummaryProgress';

// react-markdown and remark-gfm load only when a summary is shown.
const SummaryMarkdown = lazy(() => import('./SummaryMarkdown'));

const STATUSES: readonly LectureStatus[] = ['PENDING', 'PROCESSING', 'READY', 'FAILED'];

interface SummaryPanelProps {
  courseId: string;
  lectureId: string;
  lectureName: string;
  status: RowStatus;
  /** The lecture's created_at: the steps say how long ago the file was uploaded. */
  uploadedAt: string;
  onCheckAgain: () => void;
  /** "Upload again" (failed, never processed, or late): the replacement flow of the course page. */
  onReplace: () => void;
  className?: string;
  /**
   * Called once the summary area has settled: the summary has rendered, or there is none to wait
   * for (not READY, empty, error), or SUMMARY_WAIT_MS has passed. The PDF thumbnail waits for it,
   * so it never competes with the summary. Called at most once per mount.
   */
  onSettled?: () => void;
}

/** The longest the thumbnail waits for the summary (a summary that hangs must not block it). */
export const SUMMARY_WAIT_MS = 3_000;

/**
 * How many times a 409 may send the lecture back to Processing on one page visit. A 409 means the
 * server says the summary is not READY although the lecture list (or a status check) said it was.
 * Once: the poller checks it again. If READY comes back and the summary still answers 409, the
 * cycle would repeat for ever, so after that the panel says "not available right now" with Retry.
 */
const MAX_STATUS_RESETS = 1;

const WAITING: readonly RowStatus[] = ['PROCESSING', 'STUCK', 'CHECK_FAILED'];

/**
 * The summary: requested only while the lecture is READY. While it is being prepared, its steps
 * (SummaryProgress); when it becomes ready during the visit, the last step turns done and the
 * summary is revealed below it. Failed (or never processed): what happened and "Upload again".
 */
export function SummaryPanel({ courseId, lectureId, lectureName, status, uploadedAt, onCheckAgain, onReplace, onSettled, className }: SummaryPanelProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const ready = status === 'READY';
  const waiting = WAITING.includes(status);
  // The steps were shown on this visit: when it becomes ready, they stay (all done) above the summary.
  const [waited, setWaited] = useState(waiting);
  if (waiting && !waited) setWaited(true);
  const settledOnce = useRef(false);
  /** Reports "settled" once per mount, whoever calls it first. Called from effects only. */
  const settle = () => {
    if (settledOnce.current) return;
    settledOnce.current = true;
    onSettled?.();
  };
  const settleFromEffect = useEffectEvent(settle);

  // Nothing to wait for when there is no summary to show.
  useEffect(() => {
    if (!ready) settleFromEffect();
  }, [ready]);
  // A summary that takes too long (or hangs) must not hold the thumbnail back for ever.
  useEffect(() => {
    const timer = setTimeout(() => settleFromEffect(), SUMMARY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  // The panel stays mounted for the whole visit (the page is keyed by lecture), so this counts per visit.
  const statusResets = useRef(0);
  const [unavailable, setUnavailable] = useState(false);

  /** Called from the summary request when it gets a 409. */
  const onConflict = (reported: unknown) => {
    if (statusResets.current < MAX_STATUS_RESETS) {
      statusResets.current += 1;
      setLectureStatus(queryClient, courseId, lectureId, STATUSES.find((s) => s === reported) ?? 'PROCESSING');
    } else {
      setUnavailable(true);
    }
  };

  return (
    <section aria-labelledby="lecture-summary-title" className={cn('flex min-w-0 flex-col gap-5 rounded-md border border-outline-variant bg-surface p-6', className)}>
      {/* The title, with the exports beside it (below it when there is no room). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="lecture-summary-title" className="font-headline text-headline-sm text-on-surface">
          {t('lecture.summary.title')}
        </h3>
        {/* Ready on arrival. Ready during the visit: they come with the revealed summary instead, so
            nothing above the steps moves (on phones they wrap under the title). */}
        {ready && !waited && <SummaryExports lectureId={lectureId} lectureName={lectureName} />}
      </div>
      {(waiting || (ready && waited)) && (
        <SummaryProgress status={status as ProgressStatus} uploadedAt={uploadedAt} onCheckAgain={onCheckAgain} onReplace={onReplace} />
      )}
      {ready && (
        <SummaryBody
          lectureId={lectureId}
          unavailable={unavailable}
          reveal={waited ? <SummaryExports lectureId={lectureId} lectureName={lectureName} /> : null}
          onConflict={onConflict}
          onSettled={settle}
        />
      )}
      {(status === 'FAILED' || status === 'PENDING') && <SummaryFailed neverProcessed={status === 'PENDING'} onReplace={onReplace} />}
    </section>
  );
}

/** Failed, or never processed: what happened, in one sentence, and "Upload again" (the file stays below). */
function SummaryFailed({ neverProcessed, onReplace }: { neverProcessed: boolean; onReplace: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 py-4 text-center">
      <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-error-container text-on-error-container">
        <Icon name="error" size={24} />
      </span>
      <h4 className="font-headline text-title-md text-on-surface">{t(neverProcessed ? 'lecture.failed.pendingTitle' : 'lecture.failed.title')}</h4>
      <p className="max-w-md text-body-md text-on-surface-variant">{t('lecture.failed.body')}</p>
      <Button icon="upload" onClick={onReplace} className="mt-1">
        {t('lectures.replace.action')}
      </Button>
    </div>
  );
}

interface SummaryBodyProps {
  lectureId: string;
  /**
   * It became ready on this visit: a softer, longer entrance than a summary from the cache, with
   * the exports (this node) above it. Null: shown as usual.
   */
  reveal: ReactNode;
  /** 409 again after the status was already reset once on this visit. */
  unavailable: boolean;
  onConflict: (reportedStatus: unknown) => void;
  onSettled: () => void;
}

function SummaryBody({ lectureId, reveal, unavailable, onConflict, onSettled }: SummaryBodyProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const query = useQuery({
    queryKey: queryKeys.lectures.summary(lectureId),
    queryFn: async ({ signal }) => {
      try {
        return await getLectureSummary(lectureId, signal);
      } catch (error) {
        // Reported once per answer (a 4xx is not retried), never again for a cached error.
        if (isApiError(error) && error.status === 409) onConflict((error.body as { summary_status?: unknown } | undefined)?.summary_status);
        throw error;
      }
    },
  });

  const markdown = query.data?.summary?.trim();
  // A summary that replaces the loading skeleton fades in (one from the cache does not).
  const contentEnter = useContentEnter(query.data !== undefined);
  // Settled without a summary to render: an error, or an empty summary.
  const nothingToRender = query.isError || (query.data !== undefined && !markdown);
  useEffect(() => {
    if (nothingToRender) onSettled();
  }, [nothingToRender, onSettled]);

  const conflict = isApiError(query.error) && query.error.status === 409;
  if (conflict && !unavailable) return <p className="text-body-lg text-on-surface-variant">{t('lecture.summary.processing')}</p>;

  const loading = (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only" role="status">
        {t('lecture.summary.loading')}
      </span>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-4/5" />
    </div>
  );

  if (query.isError) {
    return (
      <Banner
        tone="error"
        action={
          <Button variant="secondary" size="sm" icon="refresh" loading={query.isFetching} onClick={() => void query.refetch()}>
            {t('common.retry')}
          </Button>
        }
      >
        {conflict ? (
          <p className="font-medium">{t('lecture.summary.unavailable')}</p>
        ) : (
          <>
            <p className="font-medium">{t('lecture.summary.loadError')}</p>
            <p>{errorText(describeError(query.error))}</p>
          </>
        )}
      </Banner>
    );
  }
  if (!query.data) return loading;
  if (!markdown) return <p className="text-body-lg text-on-surface-variant">{t('lecture.summary.empty')}</p>;
  return (
    <div className={reveal ? 'summary-reveal flex flex-col gap-5' : contentEnter}>
      {reveal && <div className="flex flex-wrap justify-end gap-3">{reveal}</div>}
      <Suspense fallback={loading}>
        <SummaryMarkdown markdown={markdown} onRendered={onSettled} />
      </Suspense>
    </div>
  );
}

/** PDF and Word exports, one at a time. Aborted on unmount. */
function SummaryExports({ lectureId, lectureName }: { lectureId: string; lectureName: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [pending, setPending] = useState<SummaryExportFormat | null>(null);
  const [error, setError] = useState<unknown>(null);
  const controller = useRef<AbortController | null>(null);
  const revokers = useRef(new Set<() => void>());

  useEffect(() => {
    const pendingRevokes = revokers.current;
    return () => {
      controller.current?.abort();
      pendingRevokes.forEach((revoke) => revoke());
    };
  }, []);

  const run = async (format: SummaryExportFormat) => {
    if (pending) return;
    const current = new AbortController();
    controller.current = current;
    setPending(format);
    setError(null);
    try {
      const blob = await exportSummary(lectureId, format, current.signal);
      const name = downloadName(t('lecture.summary.export.fileName', { name: lectureName }), format === 'pdf' ? 'pdf' : 'docx');
      revokers.current.add(saveBlob(blob, name));
    } catch (caught) {
      if (!current.signal.aborted) setError(caught);
    } finally {
      if (!current.signal.aborted) setPending(null);
    }
  };

  return (
    <>
      <div role="group" aria-label={t('lecture.summary.export.label')} className="flex flex-wrap gap-2">
        {(['pdf', 'word'] as const).map((format) => (
          <Button
            key={format}
            variant="secondary"
            size="sm"
            icon={format === 'pdf' ? 'pictureAsPdf' : 'description'}
            loading={pending === format}
            disabled={pending !== null && pending !== format}
            onClick={() => void run(format)}
          >
            {pending === format ? t('lecture.summary.export.exporting') : t(`lecture.summary.export.${format}`)}
          </Button>
        ))}
      </div>
      {/* Its own line under the title row. */}
      {error !== null && (
        <Banner tone="error" className="basis-full">
          {t('lecture.summary.export.failed', { reason: errorText(describeError(error)) })}
        </Banner>
      )}
    </>
  );
}
