import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { isApiError } from '../../shared/api/errors';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { useNow } from '../../shared/lib/useNow';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { isUuid } from '../../shared/lib/uuid';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import type { RecordingTexts } from './api';
import { failedOnce, useRecordings, useTexts } from './queries';
import { canDelete, isLate, isUnfinished, nameOf, paragraphsOf, stateOf, timeOf, type RecordingState } from './recording';
import { recordingDeletes } from './recordingDeletes';
import { CARD_CLASS, PAGE_CLASS, RecordingMenu, Retry, StateText, UPLOAD_AGAIN } from './RecordingFrame';

// react-markdown and remark-gfm load only when a summary is shown.
const Markdown = lazy(() => import('../../shared/ui/Markdown'));

/** /transcription/:jobId: its state, and once there is a text the transcript and the summary. */
export function RecordingPage() {
  const { jobId = '' } = useParams();
  return <RecordingById key={jobId} jobId={jobId} />;
}

function RecordingById({ jobId }: { jobId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const valid = isUuid(jobId);
  const list = useRecordings();
  const recording = list.data?.find(({ job_id }) => job_id === jobId);
  const texts = useTexts(recording);
  const deleting = useSyncExternalStore(recordingDeletes.subscribe, recordingDeletes.getSnapshot).get(jobId);
  const now = useNow(30_000, !!recording && isUnfinished(recording));
  const enter = useContentEnter(!!recording);
  // Deleted meanwhile, on another device: the list may not know yet.
  const missing = !valid || (list.data && !recording) || (isApiError(texts.error) && texts.error.status === 404);
  const name = recording && nameOf(recording);
  const state = recording && stateOf(recording);
  const noSpeech = !!texts.data && !texts.data.transcript;

  let content: ReactNode;
  if (deleting) content = <Deleting jobId={jobId} name={deleting.name} />;
  else if (missing) {
    content = (
      <div className={cn(CARD_CLASS, 'content-enter flex flex-col items-center gap-4 p-8 text-center sm:p-12')}>
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="searchOff" size={28} />
        </span>
        <h2 className="font-headline text-headline-md text-on-surface">{t('recordings.page.missingTitle')}</h2>
        <p className="max-w-md text-balance text-body-lg text-on-surface-variant">{t('recordings.page.missingBody')}</p>
      </div>
    );
  } else if (recording && state && name) {
    content = (
      <div className={cn('flex flex-col gap-4 sm:gap-6', enter)}>
        <header className="flex flex-col gap-1.5">
          <h2 dir={dirOf(name)} className="text-align-match-parent font-headline text-headline-md text-on-surface [overflow-wrap:anywhere]">
            {name}
          </h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="text-body-md text-on-surface-variant">{formatLongDate(new Date(timeOf(recording)).toISOString(), i18n.language)}</span>
            {/* The list knows the state, not that nothing was said: then the sentence below says it all. */}
            {!noSpeech && (
              <span aria-live="polite" className="inline-flex">
                <StateText key={state} state={state} />
              </span>
            )}
          </div>
        </header>
        {recording.status !== 'completed' ? (
          <Message>
            {state !== 'failed' && <p>{t('recordings.page.working')}</p>}
            {state === 'failed' && (
              <>
                <p>{t('recordings.page.failed')}</p>
                <Link to="/transcription" state={UPLOAD_AGAIN} className={buttonClass()}>
                  <Icon name="upload" size={18} />
                  {t('recordings.again')}
                </Link>
              </>
            )}
          </Message>
        ) : noSpeech ? (
          <Message>
            <p>{t('recordings.page.noSpeech')}</p>
          </Message>
        ) : texts.data ? (
          <Texts texts={texts.data} state={state} fresh={!texts.isPlaceholderData} failed={failedOnce(texts)} retry={<Retry text={t('recordings.page.loadError')} busy={texts.isFetching} onRetry={() => void texts.refetch()} />} />
        ) : failedOnce(texts) ? (
          <Retry text={t('recordings.page.loadError')} busy={texts.isFetching} onRetry={() => void texts.refetch()} />
        ) : (
          <Lines />
        )}
        {isLate(recording, now) && <p className="text-body-md text-on-surface-variant">{t('recordings.late')}</p>}
      </div>
    );
  } else if (failedOnce(list)) content = <Retry text={t('recordings.page.loadError')} busy={list.isFetching} onRetry={() => void list.refetch()} />;
  else {
    content = (
      <div className="flex flex-col gap-4 sm:gap-6">
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-5 w-40" />
        </div>
        <Lines />
      </div>
    );
  }

  return (
    <div className={PAGE_CLASS}>
      <div className="flex min-h-10 items-center justify-between gap-4">
        <Link to="/transcription" className={buttonClass({ variant: 'ghost', size: 'sm', className: '-ms-3' })}>
          <Icon name="arrowBack" size={18} />
          {t('recordings.back')}
        </Link>
        {recording && name && !deleting && !missing && canDelete(recording) && <RecordingMenu jobId={jobId} name={name} className="-me-2" onStarted={() => void navigate('/transcription')} />}
      </div>
      {content}
    </div>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <div className={cn(CARD_CLASS, 'flex flex-col items-center gap-4 p-8 text-center text-body-lg text-balance text-on-surface-variant')}>{children}</div>;
}

/** While a text is loading. */
function Lines() {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" className={cn(CARD_CLASS, 'flex min-h-[50dvh] flex-col gap-3 p-4 sm:p-6')}>
      <span role="status" className="sr-only">
        {t('recordings.page.loading')}
      </span>
      {['w-full', 'w-11/12', 'w-full', 'w-4/5'].map((width, i) => (
        <Skeleton key={i} className={cn('h-5', width)} />
      ))}
    </div>
  );
}

const TABS = ['transcript', 'summary'] as const;
type Tab = (typeof TABS)[number];

interface TextsProps {
  texts: RecordingTexts;
  state: RecordingState;
  /** False: the texts are from the state before, so the summary is still on its way. */
  fresh: boolean;
  failed: boolean;
  retry: ReactNode;
}

function Texts({ texts, state, fresh, failed, retry }: TextsProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('transcript');
  const tabs = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    // Two tabs: every arrow leads to the other one.
    const next = event.key === 'Home' ? TABS[0] : event.key === 'End' ? TABS[1] : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? TABS.find((other) => other !== tab) : undefined;
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabs.current?.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  };
  const text = texts[tab];
  let body: ReactNode;
  if (tab === 'transcript') body = <Transcript text={texts.transcript} />;
  else if (state === 'summarizing') body = <Note>{t('recordings.page.summaryWorking')}</Note>;
  else if (text) {
    body = (
      <Suspense fallback={<Bars />}>
        <div className="summary-reveal">
          {/* The headings of a summary start at h4. */}
          <h3 className="sr-only">{t('recordings.page.summary')}</h3>
          <Markdown markdown={text} />
        </div>
      </Suspense>
    );
  } else if (state === 'ready' && !fresh) body = failed ? retry : <Bars />;
  else body = <Note>{t('recordings.page.summaryFailed')}</Note>;
  return (
    <section className={CARD_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b border-outline-variant px-2 sm:px-4">
        <div ref={tabs} role="tablist" aria-label={t('recordings.page.tabs')} className="flex" onKeyDown={onKeyDown}>
          {TABS.map((name) => (
            <button
              key={name}
              id={`tab-${name}`}
              type="button"
              role="tab"
              aria-selected={tab === name}
              aria-controls="recording-text"
              tabIndex={tab === name ? 0 : -1}
              onClick={() => setTab(name)}
              className={cn(
                'relative min-h-12 rounded-sm px-3 text-label-lg -outline-offset-2 transition-colors duration-(--motion-state) after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-primary after:transition-opacity after:duration-(--motion-state)',
                tab === name ? 'text-primary' : 'text-on-surface-variant after:opacity-0 hover:text-on-surface',
              )}
            >
              {t(`recordings.page.${name}`)}
            </button>
          ))}
        </div>
        {text && <Copy key={tab} text={text} label={t(tab === 'transcript' ? 'recordings.page.copyTranscript' : 'recordings.page.copySummary')} />}
      </div>
      <div key={tab} id="recording-text" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="content-enter min-h-[50dvh] rounded-b-md p-4 -outline-offset-2 sm:p-6">
        {body}
      </div>
    </section>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="content-enter text-body-lg text-on-surface-variant">{children}</p>;

function Bars() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-11/12" />
      <Skeleton className="h-5 w-4/5" />
    </div>
  );
}

function Transcript({ text }: { text: string }) {
  return (
    <div className="flex max-w-[46rem] flex-col gap-4 text-body-lg leading-8 text-on-surface">
      {paragraphsOf(text).map((paragraph, i) => (
        <p key={i} dir={dirOf(paragraph)} className="[overflow-wrap:anywhere]">
          {paragraph}
        </p>
      ))}
    </div>
  );
}

const COPIED_MS = 2_000;

function Copy({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(setCopied, COPIED_MS, false);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => void toast.show({ tone: 'error', message: t('recordings.page.copyFailed') }),
    );
  return (
    <>
      <Button variant="ghost" size="sm" icon={copied ? 'check' : 'contentCopy'} onClick={() => void copy()}>
        {copied ? t('recordings.page.copied') : label}
      </Button>
      <span role="status" className="sr-only">
        {copied ? t('recordings.page.copied') : ''}
      </span>
    </>
  );
}

/** It waits for its delete: only that, with Undo. */
function Deleting({ jobId, name }: { jobId: string; name: string }) {
  const { t } = useTranslation();
  return (
    <Banner
      tone="warning"
      action={
        recordingDeletes.isUndoable(jobId) && (
          <Button variant="secondary" size="sm" icon="undo" onClick={() => recordingDeletes.undo(jobId)}>
            {t('lectures.delete.undo')}
          </Button>
        )
      }
    >
      <p className="font-medium [overflow-wrap:anywhere]">{t('recordings.delete.pending', { name })}</p>
    </Banner>
  );
}
