import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { cn } from '../../shared/lib/cn';
import { useNow } from '../../shared/lib/useNow';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { NameText } from '../../shared/ui/NameText';
import { Skeleton } from '../../shared/ui/Skeleton';
import type { Conversation } from './api';
import { conversationDeletes } from './conversationDeletes';
import { conversationQuery, groupByDay, titleOf, useConversations } from './queries';
import { isActive, sendStore } from './sendStore';
import { useListMotion } from './useListMotion';

interface ConversationListProps {
  currentId: string | undefined;
  onDelete: (conversation: Conversation) => void;
  /** A conversation was chosen (the phone panel closes). */
  onOpen?: () => void;
  headingLevel: 'h3' | 'h4';
}

const MINUTE = 60_000;
/** The pointer rests on a row this long: it is probably going to be opened. */
const INTENT_MS = 60;

/** The student's conversations by day. The page's side panel, and the phone panel's content. */
export function ConversationList({ currentId, onDelete, onOpen, headingLevel: Heading }: ConversationListProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const query = useConversations();
  const now = useNow(MINUTE);
  const hidden = useSyncExternalStore(conversationDeletes.subscribe, conversationDeletes.getSnapshot);
  useSyncExternalStore(sendStore.subscribe, sendStore.getVersion);
  const shown = useMemo(() => query.data?.filter((c) => !hidden.has(c.session_id)), [query.data, hidden]);
  const groups = useMemo(() => shown && groupByDay(shown, now), [shown, now]);
  const root = useRef<HTMLDivElement>(null);
  const copies = useRef<HTMLDivElement>(null);
  useListMotion(root, copies, groups?.map((g) => [g.day, ...g.conversations.map((c) => c.session_id)].join()).join() ?? '', currentId);

  // Loaded before the click, so the messages are usually there when the row is pressed.
  const queryClient = useQueryClient();
  const intent = useRef(0);
  const load = (id: string) => void queryClient.prefetchQuery(conversationQuery(id));

  if (!shown || !groups) {
    if (query.isError) {
      return (
        <div role="alert" className="flex flex-col items-start gap-3 px-2 text-body-md text-on-surface">
          <p>
            {t('assistant.list.loadError')} {errorText(describeError(query.error))}
          </p>
          <Button variant="secondary" size="sm" icon="refresh" loading={query.isFetching} onClick={() => void query.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      );
    }
    return (
      <div aria-busy="true" className="flex flex-col gap-3 px-2">
        <span role="status" className="sr-only">
          {t('assistant.list.loading')}
        </span>
        {['w-4/5', 'w-3/5', 'w-full', 'w-2/3'].map((width) => (
          <Skeleton key={width} className={cn('h-5', width)} />
        ))}
      </div>
    );
  }
  if (shown.length === 0) return <p className="px-2 text-body-md text-on-surface-variant">{t('assistant.list.empty')}</p>;

  return (
    // isolate: the selected background (-z-10) is behind every row, also while it glides.
    <div ref={root} className="relative isolate flex flex-col gap-5">
      <div ref={copies} aria-hidden="true" inert className="pointer-events-none absolute inset-x-0 top-0" />
      {groups.map(({ day, conversations }) => (
        <section key={day} className="flex flex-col gap-1">
          <Heading data-place={day} className="px-3 pb-1 text-label-md text-on-surface-variant">{t(`assistant.list.${day}`)}</Heading>
          <ul className="flex flex-col gap-0.5">
            {conversations.map((conversation) => {
              const id = conversation.session_id;
              const name = titleOf(conversation) ?? t('assistant.newConversation');
              const current = id === currentId;
              const answering = isActive(sendStore.pending(id));
              return (
                <li
                  key={id}
                  data-place={id}
                  className={cn(
                    'group relative flex items-center rounded-md transition-colors duration-(--motion-state)',
                    current ? 'text-on-primary-container' : 'text-on-surface hover:bg-surface-container has-[a:active]:bg-surface-container-high',
                  )}
                >
                  {current && <span data-selected="" aria-hidden="true" className="absolute inset-0 -z-10 rounded-md bg-primary-container" />}
                  <Link
                    to={`/assistant/${id}`}
                    aria-current={current ? 'page' : undefined}
                    data-conversation-link={id}
                    data-autofocus={current || undefined}
                    title={name}
                    onClick={onOpen}
                    onPointerEnter={() => {
                      window.clearTimeout(intent.current);
                      intent.current = window.setTimeout(load, INTENT_MS, id);
                    }}
                    onPointerLeave={() => window.clearTimeout(intent.current)}
                    onPointerDown={() => load(id)}
                    onFocus={() => load(id)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-2.5 ps-3 text-body-md transition-transform duration-(--motion-state) motion-safe:active:scale-[0.98] pointer-coarse:py-3"
                  >
                    <NameText className="min-w-0 flex-1">{name}</NameText>
                    {answering && (
                      <span className="flex shrink-0 items-center">
                        <span aria-hidden="true" className="step-pulse size-2 rounded-full bg-primary" />
                        <span className="sr-only">{t('assistant.list.answering')}</span>
                      </span>
                    )}
                  </Link>
                  <DeleteButton
                    name={name}
                    onClick={() => onDelete(conversation)}
                    className={cn(!current && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100')}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Quiet, and clearly inside the row. The area that can be pressed is larger than the box (before:). */
function DeleteButton({ name, onClick, className }: { name: string; onClick: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-label={t('assistant.delete.label', { name })}
      onClick={onClick}
      className={cn(
        'relative mx-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-on-surface-variant transition-[opacity,background-color,color] duration-(--motion-state)',
        "before:absolute before:-inset-1.5 before:content-[''] pointer-coarse:before:-inset-2",
        'hover:bg-error-container hover:text-on-error-container focus-visible:bg-error-container focus-visible:text-on-error-container active:bg-error-container active:text-on-error-container',
        className,
      )}
    >
      <Icon name="delete" size={16} />
    </button>
  );
}
