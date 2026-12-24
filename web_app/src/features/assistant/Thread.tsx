import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { AnswerView } from './AnswerView';
import type { ChatMessage } from './api';
import { answerFailure, type AnswerFailure } from './failureTexts';
import { avatarOnPhones, MoeinAvatar } from './MoeinAvatar';
import { isActive, sendStore, type PendingSend } from './sendStore';
import { flyFromComposer, useStageMotion } from './stageMotion';
import { WaitingAnswer } from './WaitingAnswer';

const failureText = {
  failed: 'assistant.problem.failed',
  search: 'assistant.problem.search',
  refused: 'assistant.problem.refused',
} as const satisfies Record<AnswerFailure, string>;

interface ThreadProps {
  conversationId: string;
  messages: readonly ChatMessage[];
  pending: PendingSend | undefined;
  /** "Ask again": the question goes to the composer. */
  onAskAgain: (question: string) => void;
  onEdit: () => void;
  /** The messages of this conversation are on the page (not while the answers' code still loads). */
  onShown: (conversationId: string) => void;
  /** Come in with a small movement (not on the first load). */
  enter: boolean;
}

/** Sent a moment ago, on this screen: the question moves from the box to its place. */
const justSent = (pending: PendingSend) => Date.now() - pending.sentAt < 500;

/** The messages, then what is happening with the question being sent. */
export function Thread({ conversationId, messages, pending, onAskAgain, onEdit, onShown, enter }: ThreadProps) {
  const { t } = useTranslation();
  const shown = useEffectEvent(onShown);
  useLayoutEffect(() => shown(conversationId), [conversationId]);
  const list = useRef<HTMLOListElement>(null);
  // A new conversation has only the question that is moving in.
  useStageMotion(list, enter && messages.length > 0);
  // The pencil: like "Edit question", it puts the text in the box. "Check again" has the arrows.
  const askAgain = (question: string) => (
    <Button variant="secondary" size="sm" icon="edit" onClick={() => onAskAgain(question)}>
      {t('assistant.problem.askAgain')}
    </Button>
  );

  return (
    <ol ref={list} aria-label={t('assistant.thread.label')} className="flex flex-col gap-6">
      {messages.map((message, i) => {
        if (message.role === 'user') {
          // Never answered, and the conversation went on (the last question's state comes from `pending`).
          const skipped = i < messages.length - 1 && messages[i + 1].role === 'user';
          return (
            <li key={message.message_id} data-piece="" className="flex flex-col gap-3">
              <Question text={message.content} />
              {skipped && <Problem actions={askAgain(message.content)}>{t('assistant.problem.noAnswer')}</Problem>}
            </li>
          );
        }
        const failure = answerFailure(message.content);
        const question = messages.slice(0, i).filter((m) => m.role === 'user').at(-1)?.content;
        const arrived = sendStore.hasArrived(message.message_id);
        return (
          <li key={message.message_id} data-piece="" data-answer={message.message_id}>
            {failure ? (
              <div className={cn(arrived && 'answer-arrive')}>
                <Problem actions={question && askAgain(question)}>{t(failureText[failure])}</Problem>
              </div>
            ) : (
              <Answer arrived={arrived}>
                <AnswerView text={message.content} arrived={arrived} />
                {sendStore.isTruncated(message.message_id) && (
                  <p className="flex items-start gap-2 text-body-md text-on-surface-variant">
                    <Icon name="info" size={18} className="mt-0.5" />
                    {t('assistant.problem.truncated')}
                  </p>
                )}
              </Answer>
            )}
          </li>
        );
      })}

      {pending && !pending.questionId && (
        <PendingQuestion pending={pending} />
      )}
      {pending && (
        <li key="outcome" data-piece="">
          {isActive(pending) ? (
            <WaitingAnswer sentAt={pending.sentAt} phase={pending.phase} />
          ) : (
            <Unfinished id={conversationId} pending={pending} askAgain={askAgain(pending.content)} onEdit={onEdit} />
          )}
        </li>
      )}
    </ol>
  );
}

function PendingQuestion({ pending }: { pending: PendingSend }) {
  const row = useRef<HTMLLIElement>(null);
  const move = useEffectEvent(() => justSent(pending) && flyFromComposer(row.current));
  useLayoutEffect(() => void move(), []);
  return (
    <li ref={row} data-piece="">
      <Question text={pending.content} />
    </li>
  );
}

function Question({ text }: { text: string }) {
  const { t } = useTranslation();
  return (
    <div data-question="" className="ms-auto w-fit max-w-[85%] rounded-lg rounded-ee-sm bg-primary-container px-4 py-3 text-on-primary-container sm:max-w-[75%]">
      <span className="sr-only">{t('assistant.thread.you')}: </span>
      {/* Each line reads in its own direction; the bubble hugs a short question. */}
      <p dir={dirOf(text)} className={cn('text-body-lg whitespace-pre-wrap [overflow-wrap:anywhere]', dirOf(text) === 'auto' && '[unicode-bidi:plaintext]')}>
        {text}
      </p>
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

/** No answer: what happened, and what the student can do. Quieter than an error banner. */
function Problem({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-md border border-outline-variant bg-surface px-4 py-3">
      <p className="flex min-w-0 flex-1 basis-56 items-start gap-2.5 text-body-md text-on-surface">
        <Icon name="warning" size={20} className="mt-0.5 text-error" />
        <span>{children}</span>
      </p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

function Unfinished({ id, pending, askAgain, onEdit }: { id: string; pending: PendingSend; askAgain: ReactNode; onEdit: () => void }) {
  const { t } = useTranslation();
  const { phase, rechecking = false, recheckFailed } = pending;
  const text = t(phase === 'noAnswer' ? 'assistant.problem.noAnswer' : phase === 'notSent' ? 'assistant.problem.notSent' : 'assistant.problem.unknown');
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
              <Button variant="secondary" size="sm" icon="refresh" loading={rechecking} onClick={() => sendStore.checkAgain(id)}>
                {t('assistant.problem.checkAgain')}
              </Button>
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
