import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { exportSummary, getLectureSummary, type LectureStatus, type SummaryExportFormat } from './api';
import { downloadName, saveBlob } from './lectureFiles';
import type { RowStatus } from './LectureStatusChip';
import { setLectureStatus } from './queries';

// react-markdown and remark-gfm load only when a summary is shown.
const SummaryMarkdown = lazy(() => import('./SummaryMarkdown'));

const STATUSES: readonly LectureStatus[] = ['PENDING', 'PROCESSING', 'READY', 'FAILED'];

interface SummaryPanelProps {
  courseId: string;
  lectureId: string;
  lectureName: string;
  status: RowStatus;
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

/** The summary: requested only while the lecture is READY; other statuses explain why there is none. */
export function SummaryPanel({ courseId, lectureId, lectureName, status, onSettled }: SummaryPanelProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const ready = status === 'READY';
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
    <section aria-labelledby="lecture-summary-title" className="flex flex-col gap-4 rounded-md border border-outline-variant bg-surface p-6">
      <h3 id="lecture-summary-title" className="font-headline text-headline-sm text-on-surface">
        {t('lecture.summary.title')}
      </h3>
      {ready && <SummaryExports lectureId={lectureId} lectureName={lectureName} />}
      {ready ? (
        <SummaryBody lectureId={lectureId} unavailable={unavailable} onConflict={onConflict} onSettled={settle} />
      ) : (
        <p className="text-body-lg text-on-surface-variant">{t(notReadyKey(status))}</p>
      )}
    </section>
  );
}

function notReadyKey(status: Exclude<RowStatus, 'READY'>) {
  switch (status) {
    case 'FAILED':
      return 'lecture.summary.failed';
    case 'PENDING':
      return 'lecture.summary.pending';
    case 'STUCK':
      return 'lectures.hint.slow';
    case 'CHECK_FAILED':
      return 'lecture.summary.checkFailed';
    default:
      return 'lecture.summary.processing';
  }
}

interface SummaryBodyProps {
  lectureId: string;
  /** 409 again after the status was already reset once on this visit. */
  unavailable: boolean;
  onConflict: (reportedStatus: unknown) => void;
  onSettled: () => void;
}

function SummaryBody({ lectureId, unavailable, onConflict, onSettled }: SummaryBodyProps) {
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
    <div className={contentEnter}>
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
    <div className="flex flex-col gap-2">
      <div role="group" aria-label={t('lecture.summary.export.label')} className="-ms-3 flex flex-wrap gap-1">
        {(['pdf', 'word'] as const).map((format) => (
          <Button
            key={format}
            variant="ghost"
            size="sm"
            icon="download"
            loading={pending === format}
            disabled={pending !== null && pending !== format}
            onClick={() => void run(format)}
          >
            {pending === format ? t('lecture.summary.export.exporting') : t(`lecture.summary.export.${format}`)}
          </Button>
        ))}
      </div>
      {error !== null && (
        <Banner tone="error">
          {t('lecture.summary.export.failed', { reason: errorText(describeError(error)) })}
        </Banner>
      )}
    </div>
  );
}
