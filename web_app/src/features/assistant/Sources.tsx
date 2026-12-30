import { queryOptions, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { playExitGhost } from '../../shared/lib/exitGhost';
import { isUuid } from '../../shared/lib/uuid';
import { buttonClass } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Icon } from '../../shared/ui/Icon';
import { NameText } from '../../shared/ui/NameText';
import { lectureNames, type Source } from './api';
import type { CitedLecture } from './citations';
import { isolate } from './text';

/** What the chips in an answer need: Markdown.tsx draws them, and knows nothing about sources. */
export const SourcesContext = createContext<{ lectures: readonly CitedLecture[]; open: (lecture: CitedLecture, from: HTMLElement) => void } | null>(null);

/**
 * The lectures as they are called now. The names saved with an answer can be missing (the lookup
 * failed then), and the lecture can have been deleted since: the backend leaves those out.
 */
const namesQuery = (ids: readonly string[]) => queryOptions({ queryKey: queryKeys.lectures.names(ids), queryFn: ({ signal }) => lectureNames(ids, signal), staleTime: 60_000 });

/** The number in the text. */
export function SourceChip({ n }: { n: number }) {
  const { t } = useTranslation();
  const sources = useContext(SourcesContext);
  const lecture = sources?.lectures.find((l) => l.numbers.includes(n));
  if (!sources || !lecture) return `[${n}]`;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={t('assistant.sources.chip', { n, name: isolate(lecture.source.lecture_name ?? t('assistant.sources.unnamed')) })}
      onClick={(event) => sources.open(lecture, event.currentTarget)}
      className="source-chip"
    >
      {n}
    </button>
  );
}

/** Under an answer: the lectures it cites. Apart from them the student's own files, which nothing says were used. */
export function SourceList({ sources, lectures, onOpen }: { sources: readonly Source[]; lectures: readonly CitedLecture[]; onOpen: (lecture: CitedLecture, from: HTMLElement) => void }) {
  const { t } = useTranslation();
  const files = sources.flatMap((s) => (s.type === 'attachment' ? [s] : []));
  const nameless = lectures.flatMap(({ source }) => (!source.lecture_name && source.lecture_id && isUuid(source.lecture_id) ? [source.lecture_id] : []));
  const names = useQuery({ ...namesQuery(nameless), enabled: nameless.length > 0 }).data?.lectures;
  if (files.length + lectures.length === 0) return null;
  return (
    <div className="mt-1 flex flex-col gap-3">
      {lectures.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h4 className="text-label-md text-on-surface-variant">{t('assistant.sources.title')}</h4>
          <ul className="flex flex-wrap gap-2">
            {lectures.map((lecture) => {
              const now = names?.find((l) => l.lecture_id === lecture.source.lecture_id);
              const course = lecture.source.course_name ?? now?.course_name;
              return (
                <li key={lecture.key} className="flex max-w-full min-w-0">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={(event) => onOpen(lecture, event.currentTarget)}
                    className="flex min-w-0 items-center gap-2.5 rounded-md border border-outline-variant bg-surface py-1.5 ps-2.5 pe-3 text-start transition-[border-color,transform] duration-(--motion-state) hover:border-primary motion-safe:active:scale-[0.98]"
                  >
                    <Icon name="menuBook" size={18} className="text-primary" />
                    <span className="flex min-w-0 flex-col">
                      <NameText className="text-label-md text-on-surface">{lecture.source.lecture_name ?? now?.lecture_name ?? t('assistant.sources.unnamed')}</NameText>
                      {course && <NameText className="text-label-sm text-on-surface-variant">{course}</NameText>}
                    </span>
                    <span className="flex shrink-0 gap-1 ps-1">
                      {lecture.numbers.map((n) => (
                        <span key={n} className="source-chip">
                          {n}
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {files.length > 0 && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-body-sm text-on-surface-variant">
          <Icon name="attachFile" size={16} />
          {t('assistant.sources.files')}:
          {files.map((file, i) => (
            <bdi key={file.attachment_id} className="[overflow-wrap:anywhere] text-align-match-parent">
              {file.original_name}
              {i < files.length - 1 && ' ·'}
            </bdi>
          ))}
        </p>
      )}
    </div>
  );
}

const GAP = 8;
/** As the sheet does, and Tailwind's sm. */
const isPhone = () => window.matchMedia?.('(width < 40rem)').matches;

/** One cited lecture and the way to it: a card beside the chip, on phones a sheet. */
export function SourceCard({ lecture, from, onClose }: { lecture: CitedLecture; from: HTMLElement; onClose: () => void }) {
  const { t } = useTranslation();
  if (isPhone()) {
    return (
      <Dialog sheet title={t('assistant.sources.card')} onClose={onClose}>
        <CardBody lecture={lecture} />
      </Dialog>
    );
  }
  return <Popover label={t('assistant.sources.card')} from={from} onClose={onClose}><CardBody lecture={lecture} /></Popover>;
}

function CardBody({ lecture: { source } }: { lecture: CitedLecture }) {
  const { t } = useTranslation();
  const id = source.lecture_id && isUuid(source.lecture_id) ? source.lecture_id : null;
  const query = useQuery({ ...namesQuery(id ? [id] : []), enabled: !!id });
  const now = query.data?.lectures[0];
  const deleted = !!query.data && !now;
  const course = now?.course_name ?? source.course_name;
  const courseId = now?.course_id ?? source.course_id;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary-container text-on-primary-container">
          <Icon name="menuBook" />
        </span>
        <div className="min-w-0">
          <p dir="auto" className="text-align-match-parent text-title-md text-on-surface [overflow-wrap:anywhere]">
            {now?.lecture_name ?? source.lecture_name ?? t('assistant.sources.unnamed')}
          </p>
          {course && (
            <p dir="auto" className="text-align-match-parent text-body-md text-on-surface-variant [overflow-wrap:anywhere]">
              {course}
            </p>
          )}
        </div>
      </div>
      {deleted ? (
        <p className="flex min-h-9 items-center gap-2 text-body-md text-on-surface-variant">
          <Icon name="info" size={18} />
          {t('assistant.sources.deleted')}
        </p>
      ) : (
        id && courseId && (
          <Link to={`/courses/${courseId}/lectures/${id}`} className={buttonClass({ variant: 'secondary', size: 'sm', className: 'min-h-9' })}>
            {t('assistant.sources.open')}
            <Icon name="arrowForward" size={16} />
          </Link>
        )
      )}
    </div>
  );
}

/** The browser's own popover: in the top layer, closed by Escape or a click elsewhere, focus goes back by itself. */
function Popover({ label, from, onClose, children }: { label: string; from: HTMLElement; onClose: () => void; children: React.ReactNode }) {
  const card = useRef<HTMLDivElement>(null);
  const closed = useEffectEvent(onClose);
  useLayoutEffect(() => {
    const node = card.current;
    if (!node) return;
    node.showPopover?.();
    // Beside the chip, inside the window; it scrolls with the page.
    const [chip, own] = [from.getBoundingClientRect(), node.getBoundingClientRect()];
    const width = document.documentElement.clientWidth;
    const above = chip.bottom + GAP + own.height > window.innerHeight - GAP;
    const left = Math.max(GAP, Math.min(chip.left + chip.width / 2 - own.width / 2, width - own.width - GAP));
    node.style.top = `${window.scrollY + (above ? chip.top - GAP - own.height : chip.bottom + GAP)}px`;
    node.style.left = `${left}px`;
    node.style.transformOrigin = `${chip.left + chip.width / 2 - left}px ${above ? '100%' : '0'}`;
    node.focus({ preventScroll: true });
    const onToggle = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'closed') return;
      if (event.type === 'beforetoggle') playExitGhost(node, node.getBoundingClientRect(), [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.98)' }]);
      // Only now: taken away earlier, the browser could not give the focus back to the chip.
      else closed();
    };
    node.addEventListener('beforetoggle', onToggle);
    node.addEventListener('toggle', onToggle);
    return () => {
      node.removeEventListener('beforetoggle', onToggle);
      node.removeEventListener('toggle', onToggle);
    };
  }, [from]);
  return (
    <div
      ref={card}
      popover="auto"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className="source-card absolute inset-auto m-0 w-72 rounded-md border border-outline-variant bg-surface p-4 text-on-surface shadow-overlay outline-none"
    >
      {children}
    </div>
  );
}
