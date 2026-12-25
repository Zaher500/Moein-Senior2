import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import i18n from '../../i18n';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { followKeyboard } from '../../shared/lib/keyboard';
import { cn } from '../../shared/lib/cn';
import { MOTION_STATE_MS, prefersReducedMotion } from '../../shared/lib/motion';
import { isUuid } from '../../shared/lib/uuid';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { Dialog } from '../../shared/ui/Dialog';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { LogoMark } from '../../shared/ui/LogoMark';
import { NameText } from '../../shared/ui/NameText';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import { useUndoDelete } from '../../shared/undo/useUndoDelete';
import { useSession } from '../auth/session';
import { preloadAnswerText, useAnswerTextReady } from './AnswerView';
import type { Conversation } from './api';
import { Composer, isTouch, nameOf } from './Composer';
import { conversationDeletes, type DeletedConversation } from './conversationDeletes';
import { ConversationList } from './ConversationList';
import { askAboutOf, nameInQuestion, withLecture, withStarter } from './lecturePrompts';
import { loadLater } from './loadLater';
import { titleOf, useConversation, useConversations } from './queries';
import { blocksSending, isActive, NEW, sendStore } from './sendStore';
import { useStageMotion, useTitleMotion } from './stageMotion';
import { answerFailure, failureText } from './failureTexts';
import { isolate, shorten } from './text';
import { searchNotice, Thread } from './Thread';
import { useLateSkeleton } from './useLateSkeleton';
import { useStarterNames } from './useStarters';
import { useFileIntake } from './useFileIntake';
import { useThreadScroll } from './useThreadScroll';
import { useWelcomeRoom } from './useWelcomeRoom';

const NEW_URL = '/assistant';
const DropHere = lazy<() => ReactNode>(() =>
  loadLater().then(
    (later) => ({ default: later.DropHere }),
    () => ({ default: () => null }), // a dropped file is still taken
  ),
);
/** After the greeting is on screen, and long before a first question can be written and answered. */
const ANSWER_CODE_AFTER_MS = 1500;
const urlOf = (id: string) => (id === NEW ? NEW_URL : `${NEW_URL}/${id}`);

/**
 * /assistant (a new conversation) and /assistant/:conversationId. One mounted page for both, so the
 * composer keeps its text and focus when the first question turns a new conversation into a real one.
 */
export function AssistantPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { conversationId } = useParams();
  const current = conversationId ?? NEW;
  const isNew = current === NEW;

  useSyncExternalStore(sendStore.subscribe, sendStore.getVersion);
  const hidden = useSyncExternalStore(conversationDeletes.subscribe, conversationDeletes.getSnapshot);
  const deleting = hidden.get(current);
  const list = useConversations();
  const validId = isNew || isUuid(current);
  const query = useConversation(current, !isNew && validId && !deleting);

  // The conversation this page has just created, until its URL is there.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const pending = sendStore.pending(current) ?? (isNew && createdId ? sendStore.pending(createdId) : undefined);
  // What is on screen. Another conversation is a new stage; one that this page has just created
  // continues the stage of the new conversation (its first question is already there).
  const [stage, setStage] = useState({ id: current, key: 0, continued: false });
  if (stage.id !== current) {
    const continued = stage.id === NEW && createdId === current;
    setStage({ id: current, key: continued ? stage.key : stage.key + 1, continued });
    if (createdId !== null) setCreatedId(null);
  }

  const missing = !validId || (isApiError(query.error) && query.error.status === 404);
  const detail = isNew || missing ? undefined : query.data;
  const messages = detail?.messages ?? [];
  // Only when a conversation is opened: one that is already on screen never goes back to loading.
  const codeReady = useAnswerTextReady();
  const waitsForCode = !codeReady && !isNew && !pending && messages.length > 0 && !stage.continued;
  const open = !missing && !deleting && (isNew || (!!detail && !waitsForCode));
  const loading = !missing && !deleting && !open && !query.isError;

  const [hadContent] = useState(open);
  const enter = stage.key > 0 || !hadContent;
  const skeleton = useLateSkeleton(loading, stage.key);
  const known = detail?.session ?? list.data?.find((c) => c.session_id === current);
  const name = (known && titleOf(known)) ?? t('assistant.newConversation');

  const [panelOpen, setPanelOpen] = useState(false);
  const [confirming, setConfirming] = useState<Conversation | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLDivElement>(null);

  // The code that draws answers. The greeting does not need it, so there it comes a little later.
  const greeting = isNew && !pending;
  useEffect(() => {
    const timer = window.setTimeout(preloadAnswerText, greeting ? ANSWER_CODE_AFTER_MS : 0);
    return () => window.clearTimeout(timer);
  }, [greeting]);
  useEffect(followKeyboard, []);
  useEffect(
    () =>
      sendStore.connect({
        queryClient,
        // The toasts and the router belong to the app: this still works after leaving the page.
        notify: (id, outcome) =>
          toast.show({
            tone: outcome === 'answered' ? 'success' : 'info',
            message: i18n.t(outcome === 'answered' ? 'assistant.toast.answered' : 'assistant.toast.problem'),
            action: { label: i18n.t('assistant.toast.show'), icon: 'forum', onClick: () => void navigate(urlOf(id)) },
          }),
      }),
    [navigate, queryClient, toast],
  );
  useLayoutEffect(() => sendStore.view(current), [current]);

  // Another conversation: the page itself stays, so focus moves here (which also reads its title).
  const previous = useRef(current);
  useEffect(() => {
    if (previous.current === current || panelOpen) return; // behind the open panel nothing can be focused
    previous.current = current;
    if (stage.continued) return;
    if (isNew && !isTouch()) box.current?.focus();
    else title.current?.focus({ preventScroll: true });
  }, [current, isNew, panelOpen, stage.continued]);

  // Phones: the panel shows which conversation was chosen, then goes; the messages change meanwhile.
  const closing = useRef(0);
  useEffect(() => () => window.clearTimeout(closing.current), []);
  const closePanel = () => {
    window.clearTimeout(closing.current);
    setPanelOpen(false);
  };
  const onChosen = () => {
    if (prefersReducedMotion()) return closePanel();
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(setPanelOpen, MOTION_STATE_MS, false);
  };

  const last = messages.at(-1);
  const arrivedId = !pending && last && sendStore.hasArrived(last.message_id) ? last.message_id : undefined;
  const failure = arrivedId && last ? answerFailure(last.content) : null;
  const notice = arrivedId && !failure ? searchNotice(messages, messages.length - 1) : undefined;
  const scroll = useThreadScroll({ ready: open || loading, stage: stage.key, continued: stage.continued, sent: pending?.token, waiting: isActive(pending), arrivedId, composer, bar });

  const send = () => {
    const text = sendStore.draft(current);
    if (!isNew) return sendStore.send(current, text, messages);
    void sendStore.sendFirst(text, (id) => {
      setCreatedId(id);
      void navigate(urlOf(id), { replace: true, flushSync: true });
    });
  };
  const fill = useCallback((change: () => void) => {
    change();
    // After React has put the text in the box: the caret goes to its end.
    requestAnimationFrame(() => {
      const node = box.current;
      node?.focus({ preventScroll: true });
      node?.setSelectionRange(node.value.length, node.value.length);
    });
  }, []);
  // Not part of the first load: with it an open conversation took one more network round trip.
  useEffect(() => {
    let stop: (() => void) | null = () => {};
    void loadLater().then(
      ({ listenForTyping }) => stop && (stop = listenForTyping(box)),
      () => {}, // the box still works with a click
    );
    return () => {
      stop?.();
      stop = null;
    };
  }, []);
  // From a lecture page: its name is ready in the box, once (a reload or Back does not write it again).
  // It is there from the first render: a box that grows while the page comes in is drawn too low for a moment.
  const askAbout = askAboutOf(useLocation().state);
  const draftAbout = () => (askAbout === undefined ? sendStore.draft(current) : withLecture(sendStore.draft(NEW), askAbout, i18n.t, i18n.language));
  const takeLecture = useEffectEvent(() => fill(() => sendStore.setDraft(NEW, draftAbout())));
  useLayoutEffect(() => {
    if (askAbout === undefined) return;
    takeLecture();
    void navigate(NEW_URL, { replace: true, state: null });
  }, [askAbout, navigate]);
  const onAskAgain = useCallback((question: string) => fill(() => sendStore.giveBack(current, question)), [current, fill]);

  /** For screen readers: what just happened to the files beside the box (what was refused is an alert of its own). */
  const [said, setSaid] = useState('');
  const addFiles = (files: File[]) => {
    void sendStore.addFiles(current, files).then((names) => setSaid(names.length > 0 ? t('assistant.files.added', { names: names.map(nameOf).join(' · ') }) : ''));
    if (!isTouch()) box.current?.focus({ preventScroll: true });
  };
  const dropping = useFileIntake(open, t('assistant.files.pasted'), addFiles);
  const onOtherFile = () => {
    fill(() => sendStore.edit(current));
    composer.current?.querySelector<HTMLInputElement>('[type=file]')?.click();
  };
  const onStartOver = () => {
    sendStore.startOver(current);
    void navigate(NEW_URL, { flushSync: true });
    fill(() => {});
  };

  const removeConversation = useUndoDelete(conversationDeletes);
  const askDelete = (conversation: Conversation) => {
    if (isActive(sendStore.pending(conversation.session_id))) {
      toast.show({ message: t('assistant.delete.busy') });
      return;
    }
    closePanel();
    setConfirming(conversation);
  };
  const remove = (conversation: Conversation) => {
    setConfirming(null);
    const id = conversation.session_id;
    // The answer may have been asked for (in another tab) while the dialog was open.
    if (isActive(sendStore.pending(id))) {
      toast.show({ message: t('assistant.delete.busy') });
      return;
    }
    const wasOpen = id === current;
    const label = titleOf(conversation) ?? t('assistant.newConversation');
    const name = isolate(shorten(label, 32)); // a toast has little room on phones
    removeConversation(
      { id, name: label },
      {
        texts: {
          pending: t('assistant.delete.pending', { name }),
          done: t('assistant.delete.done', { name }),
          failed: t('assistant.delete.failed', { name }),
        },
        onDone: () => {
          sendStore.drop(id);
          queryClient.setQueryData<Conversation[]>(queryKeys.assistant.list(), (old) => old?.filter((c) => c.session_id !== id));
          queryClient.removeQueries({ queryKey: queryKeys.assistant.detail(id) });
        },
        onUndone: () => {
          // Back to where it was: open, unless the student has moved on.
          if (wasOpen && sendStore.isViewing(NEW)) void navigate(urlOf(id), { flushSync: true });
          else requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-conversation-link="${id}"]`)?.focus());
        },
      },
    );
    if (wasOpen) void navigate(NEW_URL, { flushSync: true });
    else requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
  };

  let content;
  if (deleting) {
    content = (
      <Part key={`deleting ${stage.key}`} enter={enter}>
        <DeletingNotice item={deleting} />
      </Part>
    );
  } else if (missing) {
    content = (
      <Part key={`missing ${stage.key}`} enter={enter}>
        <NotFound titleRef={title} />
      </Part>
    );
  }
  else if (isNew && !pending) content = <Welcome key={stage.key} enter={enter} titleRef={title} onShown={scroll.open} onStart={(text) => fill(() => sendStore.setDraft(NEW, text))} />;
  else if (open && !skeleton) {
    content = (
      <Suspense fallback={<SlowCode />}>
        <Thread
          key={stage.key}
          enter={enter}
          conversationId={current}
          messages={messages}
          pending={pending}
          onAskAgain={onAskAgain}
          onEdit={() => fill(() => sendStore.edit(current))}
          onOtherFile={onOtherFile}
          onStartOver={onStartOver}
          onShown={scroll.open}
        />
      </Suspense>
    );
  } else if (query.isError) {
    content = (
      <Part key={`error ${stage.key}`} enter={enter}>
        <Banner
          tone="error"
          action={
            <Button variant="secondary" size="sm" icon="refresh" loading={query.isFetching} onClick={() => void query.refetch()}>
              {t('common.retry')}
            </Button>
          }
        >
          <p className="font-medium">{t('assistant.thread.loadError')}</p>
          <p>{errorText(describeError(query.error))}</p>
        </Banner>
      </Part>
    );
  } else content = <ThreadLoading visible={skeleton} />;

  // The title is the first question: shown once that has scrolled away. Always there for screen readers.
  const titleShown = (open || loading) && (scroll.questionGone || (messages.length === 0 && !pending));
  return (
    <div className="assistant-page mx-auto flex w-full max-w-[70rem] gap-8">
      <aside aria-label={t('assistant.conversations')} className="assistant-panel sticky hidden w-68 shrink-0 flex-col gap-4 self-start wide:flex">
        <div className="flex items-center justify-between gap-2 ps-3">
          <h2 className="font-headline text-headline-sm text-on-surface">{t('assistant.conversations')}</h2>
        </div>
        <NewConversation />
        {/* The padding keeps focus rings inside the scrolling box. The scrollbar has its own room beside the
            rows, so they keep their width when it comes and goes. */}
        <div className="-ms-1 -me-5 min-h-0 flex-1 overflow-y-auto py-1 ps-1">
          <div className="w-68">
            <ConversationList currentId={conversationId} onDelete={askDelete} headingLevel="h3" />
          </div>
        </div>
      </aside>

      <div className="relative flex min-w-0 flex-1 flex-col">
        {dropping && (
          <Suspense>
            <DropHere />
          </Suspense>
        )}
        <div
          ref={bar}
          className={cn(
            // Wide screens: only the title is in it, so it takes no room and lies over the thread when shown.
            'assistant-bar sticky z-10 -mx-4 flex h-14 shrink-0 items-center gap-2 border-b px-4 transition-[opacity,border-color] duration-(--motion-state) wide:-mb-14',
            scroll.stuck ? 'border-outline-variant' : 'border-transparent',
            !titleShown && 'wide:pointer-events-none wide:opacity-0',
            // The new conversation has its own heading; the bar is only for the button.
            (greeting || missing || deleting) && 'wide:hidden',
          )}
        >
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            aria-haspopup="dialog"
            className={buttonClass({ variant: 'secondary', size: 'sm', className: 'min-h-10 shrink-0 wide:hidden' })}
          >
            <Icon name="forum" size={18} />
            {t('assistant.conversations')}
          </button>
          {greeting ? (
            <span className="min-w-0 truncate-text font-headline text-title-md text-on-surface sm:text-headline-sm">{name}</span>
          ) : missing || deleting ? null : (
            <h2 ref={title} tabIndex={-1} className={cn(
                'flex min-w-0 flex-1 rounded-sm font-headline text-title-md text-on-surface transition-opacity duration-(--motion-state) sm:text-headline-sm',
                !titleShown && 'opacity-0',
              )}
            >
              <BarTitle key={stage.key} name={name} shown={titleShown} enter={stage.key > 0} />
            </h2>
          )}
        </div>

        <div className={cn('assistant-thread flex flex-1 flex-col', greeting ? 'justify-center' : 'pt-4 wide:pt-0')}>{content}</div>

        {(open || loading) && (
          <>
            <div className="pointer-events-none sticky bottom-[calc(var(--composer-height,6rem)+var(--keyboard,0px)+0.5rem)] z-10 flex h-0 justify-center">
              {scroll.away && !greeting && (
                <Button
                  variant={scroll.missed ? 'primary' : 'secondary'}
                  size="sm"
                  icon="arrowDownward"
                  onClick={scroll.jump}
                  className="item-enter pointer-events-auto absolute bottom-0 min-h-9 rounded-full! shadow-overlay"
                >
                  {t(scroll.missed ? 'assistant.jump.newAnswer' : 'assistant.jump.latest')}
                </Button>
              )}
            </div>
            <Composer
              ref={composer}
              boxRef={box}
              value={draftAbout()}
              onChange={(text) => sendStore.setDraft(current, text)}
              onSend={send}
              ready={open}
              refusal={sendStore.refusal(current)}
              files={sendStore.tray(current)}
              notes={sendStore.notes(current)}
              lost={sendStore.lost(current)}
              onFiles={addFiles}
              onRemoveFile={(key) => {
                setSaid(t('assistant.files.removed', { name: nameOf(sendStore.tray(current).find((f) => f.key === key)?.name ?? '') }));
                sendStore.removeFile(current, key);
              }}
              onDismissNotes={() => sendStore.dismissNotes(current)}
              quota={sendStore.quota(current)}
              blockedReason={
                pending?.phase === 'stuck' ? t('assistant.composer.waitForFile') : isActive(pending) ? t('assistant.composer.waitForAnswer') : blocksSending(pending) ? t('assistant.composer.finishFirst') : null
              }
            />
          </>
        )}
      </div>

      <p aria-live="polite" className="sr-only">
        {arrivedId ? t(failure ? failureText[failure] : 'assistant.thread.arrived') : ''} {notice && t(notice)}
      </p>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>

      {panelOpen && (
        <Dialog sheet title={t('assistant.conversations')} onClose={closePanel}>
          <NewConversation onClick={onChosen} />
          <div className="-mx-3">
            <ConversationList currentId={conversationId} onDelete={askDelete} onOpen={onChosen} headingLevel="h3" />
          </div>
        </Dialog>
      )}
      {confirming && (
        <ConfirmDeleteDialog
          name={isolate(titleOf(confirming) ?? t('assistant.newConversation'))}
          body={t('assistant.delete.body')}
          onClose={() => setConfirming(null)}
          onConfirm={() => remove(confirming)}
        />
      )}
    </div>
  );
}

/** Above the list of conversations, in the side panel and in the phone panel. */
function NewConversation({ onClick }: { onClick?: () => void }) {
  const { t } = useTranslation();
  return (
    <Link to={NEW_URL} onClick={onClick} className={buttonClass({ variant: 'secondary', fullWidth: true })}>
      <Icon name="add" size={18} />
      {t('assistant.newConversation')}
    </Link>
  );
}

const STARTERS = [
  { id: 'explain', icon: 'lightbulb' },
  { id: 'compare', icon: 'compareArrows' },
  { id: 'quiz', icon: 'quiz' },
] as const satisfies ReadonlyArray<{ id: string; icon: IconName }>;

/**
 * The empty state. A starter puts a question about one of the student's lectures in the composer, or
 * only its first words when there are no names (yet). The names come in under the same words, in room
 * that is always there, so nothing moves when they arrive.
 */
function Welcome({ titleRef, onStart, onShown, enter }: { titleRef: Ref<HTMLHeadingElement>; onStart: (text: string) => void; onShown: (id: string) => void; enter: boolean }) {
  const { t, i18n } = useTranslation();
  const names = useStarterNames();
  const [hadNames] = useState(names !== null);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => onShown(NEW), [onShown]);
  useWelcomeRoom(root);
  useStageMotion(root, enter);
  const username = useSession()?.claims.username ?? '';
  const start = (id: (typeof STARTERS)[number]['id']) =>
    onStart(withStarter(sendStore.draft(NEW), names ? t(`assistant.about.${id}`, { name: nameInQuestion(names[id], i18n.language) }) : t(`assistant.welcome.${id}Text`), t));
  return (
    <div ref={root} data-room="all" className="relative flex flex-col items-center gap-6 py-3 text-center sm:gap-8 sm:py-8">
      <div data-piece="" className="flex flex-col items-center gap-3 sm:gap-4">
        <span aria-hidden="true" className="rounded-[1.75rem] bg-primary-container p-2 sm:p-3">
          <span className="flex size-16 items-center justify-center rounded-xl bg-primary text-on-primary sm:size-20">
            <LogoMark className="size-11 sm:size-14" />
          </span>
        </span>
        <h2 ref={titleRef} tabIndex={-1} className="rounded-sm font-headline text-headline-md text-on-surface [overflow-wrap:anywhere] sm:mt-2 sm:text-headline-lg">
          {t('assistant.welcome.title', { name: username })}
        </h2>
        <p className="max-w-md text-body-lg text-on-surface-variant">{t('assistant.welcome.body')}</p>
      </div>
      <ul aria-label={t('assistant.welcome.starters')} className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
        {STARTERS.map(({ id, icon }) => (
          <li key={id} data-piece="" className="flex">
            <button
              type="button"
              onClick={() => start(id)}
              className="group flex w-full items-center gap-3 rounded-md border border-outline-variant bg-surface px-4 py-2 text-start text-body-lg text-on-surface transition-[border-color,transform] duration-(--motion-state) hover:border-primary motion-safe:active:scale-[0.98] sm:flex-col sm:items-start sm:py-4"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary-container text-on-primary-container">
                <Icon name={icon} />
              </span>
              <span className="flex w-full min-w-0 flex-col">
                {/* Phones: alone, the words are in the middle of the card. */}
                <span className={cn('transition-transform duration-(--motion-enter) ease-state', !names && 'max-sm:translate-y-2.5')}>{t(`assistant.welcome.${id}`)}</span>{' '}
                <span className="flex h-5 text-body-md text-on-surface-variant">
                  {names && (
                    <span className={cn('flex min-w-0 gap-1', !hadNames && 'content-enter')}>
                      {id === 'compare' && <span className="shrink-0">{t('assistant.about.ideasFrom')}</span>}{' '}
                      <NameText className="min-w-0">{names[id]}</NameText>
                    </span>
                  )}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BarTitle({ name, shown, enter }: { name: string; shown: boolean; enter: boolean }) {
  const root = useRef<HTMLSpanElement>(null);
  useTitleMotion(root, shown, enter);
  return (
    <span ref={root} className="flex min-w-0 font-headline text-title-md text-on-surface sm:text-headline-sm">
      <NameText className="min-w-0">{name}</NameText>
    </span>
  );
}

/** One thing that comes in and leaves as a whole. */
function Part({ enter, children }: { enter: boolean; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useStageMotion(root, enter);
  return (
    <div ref={root} data-piece="">
      {children}
    </div>
  );
}

/** The answers' code is still loading. */
function SlowCode() {
  return <ThreadLoading visible={useLateSkeleton(true, 0)} />;
}

/** Nothing to see at first: most conversations are there before a skeleton would help. */
function ThreadLoading({ visible }: { visible: boolean }) {
  const { t } = useTranslation();
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        {t('assistant.thread.loading')}
      </span>
      {visible && (
        <Part enter={false}>
          {/* Wide screens: under the title, which is shown while loading. */}
          <div className="content-enter flex flex-col gap-6 wide:pt-16">
            <Skeleton className="ms-auto h-13 w-1/2 rounded-lg" />
            <div className="flex gap-3">
              <Skeleton className="size-9 rounded-md" />
              <div className="flex flex-1 flex-col gap-3 pt-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-3/5" />
              </div>
            </div>
          </div>
        </Part>
      )}
    </div>
  );
}

function NotFound({ titleRef }: { titleRef: Ref<HTMLHeadingElement> }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-4 rounded-md border border-outline-variant bg-surface p-8 text-center sm:p-12">
      <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
        <Icon name="searchOff" size={28} />
      </span>
      <h2 ref={titleRef} tabIndex={-1} className="rounded-sm font-headline text-headline-md text-on-surface">
        {t('assistant.notFound.title')}
      </h2>
      <p className="max-w-md text-body-lg text-on-surface-variant">{t('assistant.notFound.body')}</p>
      <Link to={NEW_URL} className={buttonClass({ className: 'mt-2' })}>
        <Icon name="add" size={18} />
        {t('assistant.newConversation')}
      </Link>
    </div>
  );
}

/** Opened by its URL or Back while its delete can still be undone. */
function DeletingNotice({ item }: { item: DeletedConversation }) {
  const { t } = useTranslation();
  const undoable = conversationDeletes.isUndoable(item.id);
  return (
    <Banner
      tone="warning"
      action={
        undoable ? (
          <Button variant="secondary" size="sm" icon="undo" onClick={() => conversationDeletes.undo(item.id)}>
            {t('lectures.delete.undo')}
          </Button>
        ) : undefined
      }
    >
      <p className="font-medium [overflow-wrap:anywhere]">{t('assistant.delete.pending', { name: item.name })}</p>
      <p>{t(undoable ? 'assistant.delete.undoable' : 'assistant.delete.tooLate')}</p>
    </Banner>
  );
}
