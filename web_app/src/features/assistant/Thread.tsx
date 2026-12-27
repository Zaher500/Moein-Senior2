import { memo, startTransition, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { AnswerView } from './AnswerView';
import type { ChatMessage } from './api';
import { answerFailure, failureText } from './failureTexts';
import { FileCard } from './FileCard';
import { canRetry, type ChatFile } from './files';
import { isTouch, nameOf } from './Composer';
import { later } from './loadLater';
import { avatarOnPhones, MoeinAvatar } from './MoeinAvatar';
import { isActive, sendStore, type PendingSend } from './sendStore';
import { flyFromComposer, useStageMotion } from './stageMotion';
import { WaitingAnswer } from './WaitingAnswer';

interface ThreadProps {
  conversationId: string;
  messages: readonly ChatMessage[];
  pending: PendingSend | undefined;
  /** "Ask again": the question goes to the composer. The same function every time (the rows are memoized). */
  onAskAgain: (question: string) => void;
  onEdit: () => void;
  /** Another file in place of the one that failed: the question goes back to the box, and the file picker opens. */
  onOtherFile: () => void;
  /** The question goes to a new conversation. */
  onStartOver: () => void;
  /** The messages of this conversation are on the page (not while the answers' code still loads). */
  onShown: (conversationId: string) => void;
  /** Come in with a small movement (not on the first load). */
  enter: boolean;
}

/**
 * Can this answer, whose search failed, still rest on the lectures? The backend says so when any one of
 * its searches failed: another may have found passages. It is also given the earlier answers.
 */
const restsOnLectures = (messages: readonly ChatMessage[], at: number) =>
  !!messages[at].sources?.some((s) => s.type === 'course') || messages.slice(0, at).some((m) => m.role === 'assistant');

/** What to say about the search for the answer at `at`, when it failed. */
export const searchNotice = (messages: readonly ChatMessage[], at: number) =>
  !sendStore.searchFailed(messages[at].message_id) ? undefined : restsOnLectures(messages, at) ? 'assistant.problem.searchPart' : 'assistant.problem.searchNone';

/** Sent a moment ago, on this screen: the question moves from the box to its place. */
const justSent = (pending: PendingSend) => Date.now() - pending.sentAt < 500;

/** The messages, then what is happening with the question being sent. */
export function Thread({ conversationId, messages, pending, onAskAgain, onEdit, onOtherFile, onStartOver, onShown, enter }: ThreadProps) {
  const { t } = useTranslation();
  const shown = useEffectEvent(onShown);
  useLayoutEffect(() => shown(conversationId), [conversationId]);
  const list = useRef<HTMLOListElement>(null);
  // A new conversation has only the question that is moving in.
  useStageMotion(list, enter && messages.length > 0);
  const from = useOlderLater(list, messages.length);
  const askAgain = (question: string) => <AskAgain question={question} onAskAgain={onAskAgain} />;

  return (
    <ol ref={list} aria-label={t('assistant.thread.label')} className="flex flex-col gap-6">
      {messages.slice(from).map((message, n) => {
        const i = from + n;
        const id = message.message_id;
        if (message.role === 'user') {
          return (
            <QuestionRow
              key={id}
              text={message.content}
              files={pending?.questionId === id ? pending.files : sendStore.filesOf(id)}
              // Never answered, and the conversation went on (the last question's state comes from `pending`).
              skipped={i < messages.length - 1 && messages[i + 1].role === 'user'}
              onAskAgain={onAskAgain}
            />
          );
        }
        return (
          <AnswerRow
            key={id}
            message={message}
            question={messages.slice(0, i).filter((m) => m.role === 'user').at(-1)?.content}
            arrived={sendStore.hasArrived(id)}
            truncated={sendStore.isTruncated(id)}
            search={searchNotice(messages, i)}
            onAskAgain={onAskAgain}
          />
        );
      })}

      {pending && !pending.questionId && (
        <PendingQuestion conversationId={conversationId} pending={pending} />
      )}
      {pending && (
        <Outcome key="outcome" phase={pending.phase}>
          {isActive(pending) ? (
            <WaitingAnswer {...pending} />
          ) : pending.phase === 'fileProblem' || pending.phase === 'stuck' ? (
            <FileTrouble id={conversationId} pending={pending} onEdit={onEdit} onOtherFile={onOtherFile} onStartOver={onStartOver} />
          ) : (
            <Unfinished id={conversationId} pending={pending} askAgain={askAgain(pending.content)} onEdit={onEdit} />
          )}
        </Outcome>
      )}
    </ol>
  );
}

/**
 * What is happening with the question. A button that was pressed here goes away with its notice: the
 * keyboard's place stays on this row, and goes to the message box when the row ends.
 */
function Outcome({ phase, children }: { phase: string; children: ReactNode }) {
  const row = useRef<HTMLLIElement>(null);
  const inside = useRef(false);
  const lost = () => inside.current && document.activeElement === document.body;
  useLayoutEffect(() => {
    if (lost()) row.current?.focus({ preventScroll: true });
  }, [phase]);
  useLayoutEffect(
    () => () =>
      queueMicrotask(() => {
        if (lost() && !isTouch()) document.querySelector<HTMLElement>('[data-composer] textarea')?.focus({ preventScroll: true });
      }),
    [],
  );
  return (
    <li
      ref={row}
      data-piece=""
      tabIndex={-1}
      className="rounded-md"
      onFocus={() => (inside.current = true)}
      onBlur={(event) => {
        // Without a next element the focus was lost, not moved.
        if (event.relatedTarget) inside.current = false;
      }}
    >
      {children}
    </li>
  );
}

/** Drawn at once; the rest of a long conversation comes a moment later, above them. */
const FIRST_DRAWN = 20;

/** The index of the first message to draw. The page does not move when the older ones come. */
function useOlderLater(list: RefObject<HTMLOListElement | null>, count: number): number {
  const [all, setAll] = useState(count <= 2 * FIRST_DRAWN);
  const [first] = useState(all ? 0 : count - FIRST_DRAWN);
  const anchor = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (all) {
      // Its place in the list was the top: how far down it is now is how much came above it.
      const added = anchor.current ? anchor.current.offsetTop - list.current!.offsetTop : 0;
      if (added > 0) window.scrollTo({ top: window.scrollY + added, behavior: 'instant' });
      anchor.current = null;
      page().style.overflowAnchor = '';
      return;
    }
    anchor.current = list.current!.firstElementChild as HTMLElement;
    page().style.overflowAnchor = 'none'; // the browser must not do it too
    const id = setTimeout(() => startTransition(() => setAll(true)), OLDER_AFTER_MS);
    return () => {
      clearTimeout(id);
      page().style.overflowAnchor = '';
    };
  }, [all, list]);
  return all ? 0 : first;
}
/** Once the messages have come in (stageMotion.ts). */
const OLDER_AFTER_MS = 350;
const page = () => document.documentElement;

// Rows are drawn again only when something about them changed: typing must not touch 200 messages.

const QuestionRow = memo(function QuestionRow({ text, files, skipped, onAskAgain }: { text: string; files?: readonly ChatFile[]; skipped: boolean; onAskAgain: (question: string) => void }) {
  const { t } = useTranslation();
  return (
    <li data-piece="" className="flex flex-col gap-3">
      <Question text={text} files={files} />
      {skipped && <Problem actions={<AskAgain question={text} onAskAgain={onAskAgain} />}>{t('assistant.problem.noAnswer')}</Problem>}
    </li>
  );
});

interface AnswerRowProps {
  message: ChatMessage;
  question?: string;
  arrived: boolean;
  truncated: boolean;
  search?: ReturnType<typeof searchNotice>;
  onAskAgain: (question: string) => void;
}
const AnswerRow = memo(function AnswerRow({ message, question, arrived, truncated, search, onAskAgain }: AnswerRowProps) {
  const { t } = useTranslation();
  const failure = answerFailure(message.content);
  const askAgain = question && <AskAgain question={question} onAskAgain={onAskAgain} />;
  return (
    <li data-piece="" data-answer={message.message_id}>
      {failure ? (
        <div className={cn(arrived && 'answer-arrive')}>
          <Problem actions={askAgain}>{t(failureText[failure])}</Problem>
        </div>
      ) : (
        <Answer arrived={arrived}>
          {search && (
            <Problem tone="warning" actions={askAgain}>
              {t(search)}
            </Problem>
          )}
          <AnswerView text={message.content} sources={message.sources} arrived={arrived} />
          {truncated && <Note>{t('assistant.problem.truncated')}</Note>}
        </Answer>
      )}
    </li>
  );
});

/** The pencil: like "Edit question", it puts the text in the box. "Check again" has the arrows. */
function AskAgain({ question, onAskAgain }: { question: string; onAskAgain: (question: string) => void }) {
  const { t } = useTranslation();
  return (
    <Button variant="secondary" size="sm" icon="edit" onClick={() => onAskAgain(question)}>
      {t('assistant.problem.askAgain')}
    </Button>
  );
}

function PendingQuestion({ conversationId, pending }: { conversationId: string; pending: PendingSend }) {
  const row = useRef<HTMLLIElement>(null);
  const move = useEffectEvent(() => justSent(pending) && flyFromComposer(row.current));
  /** Not asked, so its text is in the message box again (else it is saved now, and a message here). */
  const isBack = useEffectEvent(() => sendStore.draft(conversationId).includes(pending.content));
  useLayoutEffect(() => {
    const node = row.current;
    void move();
    return () => {
      if (node && isBack()) later()?.backToComposer(node);
    };
  }, []);
  return (
    <li ref={row} data-piece="">
      <Question text={pending.content} files={pending.files} />
    </li>
  );
}

function Question({ text, files = [] }: { text: string; files?: readonly ChatFile[] }) {
  const { t } = useTranslation();
  const own = files.filter((f) => !f.other);
  const bubble = (
    <div data-question="" className="ms-auto w-fit max-w-[85%] rounded-lg rounded-ee-sm bg-primary-container px-4 py-3 text-on-primary-container sm:max-w-[75%]">
      <span className="sr-only">{t('assistant.thread.you')}: </span>
      {/* Each line reads in its own direction; the bubble hugs a short question. */}
      <p dir={dirOf(text)} className={cn('text-body-lg whitespace-pre-wrap [overflow-wrap:anywhere]', dirOf(text) === 'auto' && '[unicode-bidi:plaintext]')}>
        {text}
      </p>
    </div>
  );
  if (own.length === 0) return bubble;
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={t('assistant.files.label')} className="flex flex-wrap justify-end gap-2">
        {own.map((file) => (
          <li key={file.key} className="w-[calc(50%-0.25rem)] min-w-0 sm:w-56">
            <FileCard file={file} />
          </li>
        ))}
      </ul>
      {bubble}
    </div>
  );
}

/**
 * Phones: the mark and the name above the text, so the text has the full width. An answer that has
 * just arrived takes the waiting line's place: the mark does not move, only the text comes in.
 */
function Answer({ arrived, children }: { arrived: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <div className="flex items-center gap-2 sm:items-start">
        <MoeinAvatar className={avatarOnPhones} />
        {/* A heading, so a screen reader can go from answer to answer (the answers' own ones start at h4). */}
        <h3 className="font-headline text-label-lg text-primary sm:sr-only">{t('app.name')}</h3>
      </div>
      <div className={cn('flex min-w-0 flex-1 flex-col gap-3 sm:pt-1', arrived && 'answer-arrive')}>{children}</div>
    </div>
  );
}

/** Something to know about the answer above it. */
function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-body-md text-on-surface-variant">
      <Icon name="info" size={18} className="mt-0.5" />
      {children}
    </p>
  );
}

/**
 * What happened, and what the student can do. No answer: quieter than an error banner, with a red mark.
 * `warning`: there is an answer, but something is wrong with it (the same box as for a refused file).
 */
function Problem({ children, actions, tone = 'error' }: { children: ReactNode; actions?: ReactNode; tone?: 'error' | 'warning' }) {
  const warning = tone === 'warning';
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-3 rounded-md border px-4 py-3', warning ? 'border-warning bg-warning-container text-on-warning-container' : 'border-outline-variant bg-surface text-on-surface')}>
      <p className="flex min-w-0 flex-1 basis-56 items-start gap-2.5 text-body-md">
        <Icon name="warning" size={20} className={cn('mt-0.5', !warning && 'text-error')} />
        <span>{children}</span>
      </p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

function Unfinished({ id, pending, askAgain, onEdit }: { id: string; pending: PendingSend; askAgain: ReactNode; onEdit: () => void }) {
  const { t } = useTranslation();
  const { phase, rechecking = false, recheckFailed, ended } = pending;
  // The server has failed: there is nothing to check again.
  const final = phase === 'noAnswer' && !!ended;
  const text = t(final ? 'assistant.problem.failed' : phase === 'noAnswer' ? 'assistant.problem.noAnswer' : phase === 'notSent' ? 'assistant.problem.notSent' : 'assistant.problem.unknown');
  return (
    <div role="status">
      <Problem
        actions={
          <>
            {phase === 'notSent' ? (
              <Button size="sm" icon="send" loading={rechecking} onClick={() => void sendStore.sendAgain(id)}>
                {t('assistant.problem.sendAgain')}
              </Button>
            ) : (
              !final && (
                <Button variant="secondary" size="sm" icon="refresh" loading={rechecking} onClick={() => sendStore.checkAgain(id)}>
                  {t('assistant.problem.checkAgain')}
                </Button>
              )
            )}
            {phase === 'noAnswer' && askAgain}
            {phase === 'notSent' && (
              <Button variant="secondary" size="sm" icon="edit" disabled={rechecking} onClick={onEdit}>
                {t('assistant.problem.edit')}
              </Button>
            )}
          </>
        }
      >
        {text} {recheckFailed && t('assistant.problem.offline')}
      </Problem>
    </div>
  );
}

/** Its files stop the question. What happened to which file, and the ways on. */
function FileTrouble({ id, pending, onEdit, onOtherFile, onStartOver }: { id: string; pending: PendingSend; onEdit: () => void; onOtherFile: () => void; onStartOver: () => void }) {
  const { t } = useTranslation();
  const { files, phase, rechecking = false, recheckFailed } = pending;
  if (phase === 'stuck') {
    return (
      <div role="status">
        <Problem
          actions={
            <>
              <Button variant="secondary" size="sm" icon="refresh" loading={rechecking} onClick={() => sendStore.checkFiles(id)}>
                {t('assistant.problem.checkAgain')}
              </Button>
              <Button variant="secondary" size="sm" icon="add" onClick={onStartOver}>
                {t('assistant.files.newConversation')}
              </Button>
            </>
          }
        >
          {t('assistant.files.stuck')} {recheckFailed && t('assistant.problem.offline')}
        </Problem>
      </div>
    );
  }
  const failed = files?.find((f) => f.why);
  const why = failed?.why ?? 'unreadable';
  return (
    <div role="status" className="content-enter">
      <Problem
        actions={
          <>
            {canRetry(why) ? (
              <Button size="sm" icon="upload" onClick={() => sendStore.retryFile(id)}>
                {t('assistant.files.retry')}
              </Button>
            ) : why === 'limit' ? (
              <Button size="sm" icon="add" onClick={onStartOver}>
                {t('assistant.files.newConversation')}
              </Button>
            ) : (
              <Button size="sm" icon="attachFile" onClick={onOtherFile}>
                {t('assistant.files.another')}
              </Button>
            )}
            <Button variant="secondary" size="sm" icon="send" onClick={() => sendStore.sendWithoutFile(id)}>
              {t('assistant.files.without')}
            </Button>
            <Button variant="secondary" size="sm" icon="edit" onClick={onEdit}>
              {t('assistant.problem.edit')}
            </Button>
          </>
        }
      >
        {t(`assistant.files.failed.${why}`, { name: nameOf(failed?.name ?? '') })} {t('assistant.files.notSent')}
      </Problem>
    </div>
  );
}
