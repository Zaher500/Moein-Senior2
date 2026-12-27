import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { canAnimate, EASE_ENTER, inlineSign, MOTION_ENTER_MS } from '../../shared/lib/motion';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Icon } from '../../shared/ui/Icon';
import { NameText } from '../../shared/ui/NameText';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import type { Quiz } from './api';
import { attemptStore, type AttemptState } from './attemptStore';
import { answerState } from './choices';
import { LeaveGuard } from './LeaveGuard';
import { QuestionList } from './QuestionList';
import { QuestionView } from './QuestionView';
import { CARD_CLASS, Heading, QUIZ_PAGE_CLASS } from './QuizFrame';
import { SaveStatus } from './SaveStatus';
import { SubmitDialog } from './SubmitDialog';
import { usePhone } from '../../shared/lib/usePhone';
import { useSubmitQuiz } from './useSubmitQuiz';

/** How far the next question travels while it fades in, and how visible it starts: never an empty card. */
const SHIFT_PX = 24;
const START_OPACITY = 0.3;

/** An open attempt, one question at a time. `enter`: it takes the place of the start screen (a new page moves in by itself). */
export function TakeQuiz({ quiz, attempt, enter }: { quiz: Quiz; attempt: AttemptState; enter: boolean }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const { questions } = quiz;
  const { attemptId, answers } = attempt;
  const total = questions.length;
  const isOpen = (i: number) => answerState(questions[i], answers[questions[i].question_id]) === 'open';
  const openOnes = questions.map((_, i) => i).filter(isOpen);
  // Coming back: at the first question without an answer; with none left at the end, where the quiz is submitted.
  const [wanted, setIndex] = useState(() => openOnes[0] ?? total - 1);
  // Whoever asks for a question, it is one of them.
  const index = Math.min(Math.max(wanted, 0), total - 1);
  /** Submitted too early: going through the questions left. */
  const [gaps, setGaps] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const submitting = useSubmitQuiz(attempt);

  const heading = useRef<HTMLHeadingElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const previous = useRef(index);
  const focusQuestion = useEffectEvent(() => heading.current?.focus({ preventScroll: true }));
  // The start screen is gone: the first question takes over.
  useEffect(() => focusQuestion(), []);
  useLayoutEffect(() => {
    const step = index - previous.current;
    previous.current = index;
    if (!step) return;
    window.scrollTo({ top: 0 });
    focusQuestion();
    const node = stage.current;
    if (!canAnimate(node)) return;
    // The next one comes from where the reading goes, the previous one from where it came.
    node.animate([{ opacity: START_OPACITY, transform: `translateX(${Math.sign(step) * inlineSign(node) * SHIFT_PX}px)` }, { opacity: 1, transform: 'none' }], {
      duration: MOTION_ENTER_MS,
      easing: EASE_ENTER,
    });
  }, [index]);

  const go = (to: number) => {
    setGaps(false);
    setListOpen(false);
    setIndex(to);
  };
  const goToGap = (to: number) => {
    // At once: from the list on phones, the focus can go to the question only when the sheet is gone.
    flushSync(() => {
      setGaps(true);
      setListOpen(false);
      setIndex(to);
    });
    if (to === index) heading.current?.focus();
  };
  const submit = () => {
    if (openOnes.length) return goToGap(openOnes[0]);
    setListOpen(false);
    void submitting.ask();
  };

  const question = questions[index];
  const last = index === total - 1;
  // Filling the gaps, "Next" goes from gap to gap. With none left the way on is to submit, and also at the end
  // when only the last question is left: submitting stays there and says so.
  const nextGap = gaps ? (openOnes.find((i) => i > index) ?? openOnes.find((i) => i !== index)) : undefined;
  const atEnd = (gaps && !openOnes.length) || (last && nextGap === undefined);
  const position = { number: index + 1, total };
  // The highlighted button is the next step: "Next" until every question has an answer.
  const submitButton = (variant: 'primary' | 'secondary', className?: string) => (
    <Button variant={variant} onClick={submit} loading={submitting.step === 'saving'} className={className}>
      {t('quiz.take.submit')}
    </Button>
  );
  const buttons = (
    <>
      <Button variant="secondary" icon="chevronLeft" disabled={index === 0} onClick={() => go(index - 1)} className="max-sm:px-3 max-[22.5rem]:px-2 max-[22.5rem]:[&>svg]:hidden">
        {t('quiz.take.previous')}
      </Button>
      {phone && (
        <button
          type="button"
          aria-label={t('quiz.list.open', position)}
          aria-haspopup="dialog"
          onClick={() => setListOpen(true)}
          className="inline-flex h-10 min-w-0 items-center gap-1.5 rounded-md px-2 max-[22.5rem]:px-1 text-label-lg text-primary hover:bg-surface-container"
        >
          {/* The number is there when it fits beside the word; else it wraps into the part that is cut off. */}
          <span className="flex h-5 min-w-0 flex-wrap justify-center gap-x-1.5 overflow-hidden">
            {t('quiz.list.title')}
            <bdi dir="ltr" className="font-normal">
              {position.number}/{total}
            </bdi>
          </span>
          <Icon name="expandMore" size={18} className="rotate-180 max-[25rem]:hidden" />
        </button>
      )}
      {atEnd ? (
        submitButton('primary', 'max-sm:px-3 max-[22.5rem]:px-2 whitespace-nowrap')
      ) : (
        <Button onClick={() => (nextGap === undefined ? go(index + 1) : goToGap(nextGap))} className="max-sm:px-3">
          {t(nextGap === undefined || phone ? 'quiz.take.next' : 'quiz.take.nextOpen')}
          <Icon name="chevronRight" size={18} className="max-[22.5rem]:hidden" />
        </Button>
      )}
    </>
  );
  const list = <QuestionList questions={questions} answers={answers} index={index} onGo={go} />;

  return (
    <div className={cn(QUIZ_PAGE_CLASS, 'short:gap-3 short:sm:-mt-3', enter && 'content-enter')}>
      <div className={cn('flex flex-col gap-2 sm:p-5 short:sm:grid short:sm:grid-cols-[1fr_auto] short:sm:items-center short:sm:gap-x-6 short:sm:px-5 short:sm:py-3', 'sm:rounded-md sm:border sm:border-outline-variant sm:bg-surface')}>
        <h2 className="flex text-label-lg text-on-surface-variant">
          <NameText className="min-w-0">{quiz.title}</NameText>
        </h2>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="font-headline text-headline-sm text-on-surface">{t('quiz.take.position', position)}</p>
          {Object.keys(answers).length > 0 && <SaveStatus save={attempt.save} />}
        </div>
        <div className="short:col-span-full">
          <ProgressBar label={t('quiz.take.progress')} value={((total - openOnes.length) / total) * 100} />
        </div>
      </div>

      <div className="grid items-start gap-6 short:gap-4 wide:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col">
          {/* Never shorter than this, so its edge and the buttons stay where they are between short questions. */}
          <section className={cn(CARD_CLASS, 'min-h-[calc(100dvh-17rem)] overflow-clip p-4 sm:min-h-[min(100dvh-22rem,31rem)] sm:p-8 short:sm:min-h-[calc(100dvh-16.5rem)] short:sm:px-6 short:sm:py-4')}>
            <div ref={stage}>
              {gaps && (
                <Banner tone="info" className="mb-5 short:mb-3 short:py-2">
                  {t('quiz.left', { count: openOnes.length })}
                </Banner>
              )}
              <QuestionView
                key={question.question_id}
                question={question}
                {...position}
                answer={answers[question.question_id]}
                onChoose={(answer) => attemptStore.choose(attemptId, question.question_id, answer)}
                headingRef={heading}
              />
            </div>
          </section>
          {/* On phones a bar at the bottom of the window; else under the question, and never below the window. */}
          {phone ? (
            createPortal(
              <div data-bottom-bar="" className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 border-t border-outline-variant bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                {buttons}
              </div>,
              document.body,
            )
          ) : (
            <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 bg-background py-4 short:py-2.5">{buttons}</div>
          )}
        </div>
        {!phone && (
          <aside aria-label={t('quiz.list.title')} className={cn(CARD_CLASS, 'flex flex-col gap-4 p-5 wide:sticky wide:top-24')}>
            <Heading>{t('quiz.list.title')}</Heading>
            {list}
            {!atEnd && submitButton(openOnes.length ? 'secondary' : 'primary')}
          </aside>
        )}
      </div>

      {listOpen && (
        <Dialog sheet title={t('quiz.list.title')} onClose={() => setListOpen(false)}>
          {list}
          {submitButton(openOnes.length ? 'secondary' : 'primary')}
        </Dialog>
      )}
      <SubmitDialog step={submitting.step} onAsk={() => void submitting.ask()} onSubmit={() => void submitting.submit()} onClose={submitting.cancel} />
      <LeaveGuard unsaved={Object.keys(attempt.unsaved).length > 0} />
    </div>
  );
}
