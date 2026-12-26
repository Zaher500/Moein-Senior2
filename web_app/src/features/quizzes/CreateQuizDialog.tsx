import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Checkbox } from '../../shared/ui/Checkbox';
import { Dialog } from '../../shared/ui/Dialog';
import { TextField } from '../../shared/ui/TextField';
import { useToast } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import type { QuizChoices, QuizMode } from './api';
import { createQuiz, runningCreation, type CreateOutcome, type CreateProblem } from './create';
import { showPreparing } from './preparing';
import { usePhone } from '../../shared/lib/usePhone';

export interface QuizLecture {
  id: string;
  name: string;
  /** Why no quiz can be made from it. */
  reason?: 'fileType' | 'noFile';
}
/** What the form was opened for: one lecture, or a course (a quiz from several of its lectures). */
export type QuizTarget = { kind: 'lecture'; courseId: string; lecture: QuizLecture } | { kind: 'exam'; courseId: string; courseName: string; lectures: QuizLecture[] };

/** Opened from the page of a quiz that failed or is late: its choices, and the quiz the new one takes the place of. */
export interface QuizFormStart {
  initial?: Partial<QuizChoices>;
  replaces?: string;
}

const LECTURE_COUNTS = [5, 10, 15, 20];
const EXAM_COUNTS = [5, 10, 15, 20, 25, 30];
const DEFAULT_COUNT = 10;
export const MAX_LECTURES = 10;
const MAX_TOPIC = 120;
const MAX_TITLE = 255;
/** Then a line says that the window can be closed. */
const SLOW_AFTER_MS = 4_000;
const MODES: QuizMode[] = ['mixed', 'mcq', 'true_false'];

/** Open forms, by lecture or course: a creation that ends while its form is open is told there, not in a toast. */
const openForms = new Set<string>();

const isTouch = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const shorten = (title: string) => [...title].slice(0, MAX_TITLE).join('');

export function CreateQuizDialog({ target, initial, replaces, onClose }: { target: QuizTarget; onClose: () => void } & QuizFormStart) {
  const { t } = useTranslation();
  const phone = usePhone();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const exam = target.kind === 'exam';
  const targetId = exam ? target.courseId : target.lecture.id;
  const usable = exam ? target.lectures.filter((lecture) => !lecture.reason) : [];
  const allFit = usable.length <= MAX_LECTURES;

  const [about, setAbout] = useState<'whole' | 'topic'>(initial?.kind === 'topic' ? 'topic' : 'whole');
  const [topic, setTopic] = useState(initial?.topic ?? '');
  const [chosen, setChosen] = useState(() => {
    const before = initial?.lectureIds?.filter((id) => usable.some((lecture) => lecture.id === id)) ?? [];
    return new Set(before.length ? before : allFit ? usable.map((lecture) => lecture.id) : []);
  });
  const counts = exam ? EXAM_COUNTS : LECTURE_COUNTS;
  const [wanted, setWanted] = useState(counts.find((count) => count >= (initial?.count ?? DEFAULT_COUNT)) ?? DEFAULT_COUNT);
  const [mode, setMode] = useState<QuizMode>(initial?.mode ?? 'mixed');
  // Every lecture needs a question of its own: a smaller number moves up, and comes back with fewer lectures.
  const count = counts.find((other) => other >= Math.max(wanted, chosen.size)) ?? wanted;

  const [missing, setMissing] = useState(false);
  const [problem, setProblem] = useState<CreateProblem | null>(null);
  const [creating, setCreating] = useState(() => !!runningCreation(targetId));
  const [slow, setSlow] = useState(false);
  const topicField = useRef<HTMLInputElement>(null);
  /** Pressed, not chosen with the arrow keys: the caret goes to the topic, once it can be seen. */
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (picked && about === 'topic') topicField.current?.focus();
  }, [picked, about]);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    openForms.add(targetId);
    return () => {
      mounted.current = false;
      openForms.delete(targetId);
    };
  }, [targetId]);
  useEffect(() => {
    if (!creating) return;
    const timer = setTimeout(setSlow, SLOW_AFTER_MS, true);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [creating]);

  const finish = (outcome: CreateOutcome) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.lists() });
    if (mounted.current) {
      setCreating(false);
      if ('problem' in outcome) return setProblem(outcome.problem);
      onClose();
      showPreparing(queryClient, user.user_id, outcome);
      return void navigate(`/quizzes/${outcome.quizId}`);
    }
    if (openForms.has(targetId)) return; // opened again: that one tells
    if ('problem' in outcome) toast.show({ tone: 'error', message: t(problemText(outcome.problem, exam)) });
    else toast.show({ message: t('quiz.create.started'), action: { label: t('quiz.watch.show'), icon: 'quiz', onClick: () => void navigate(`/quizzes/${outcome.quizId}`) } });
  };
  // Closed while it was creating, and opened again: the same creation goes on.
  const join = useEffectEvent(() => void runningCreation(targetId)?.then(finish));
  useEffect(() => join(), []);

  const submit = async () => {
    if (creating) return;
    const text = topic.trim().replace(/\s+/g, ' ');
    if (exam ? !chosen.size : about === 'topic' && !text) {
      setMissing(true);
      topicField.current?.focus();
      return;
    }
    setProblem(null);
    setCreating(true);
    const name = exam ? target.courseName : target.lecture.name;
    const kind = exam ? 'exam' : about === 'topic' ? 'topic' : 'lecture';
    finish(
      await createQuiz(
        user.user_id,
        {
          kind,
          courseId: target.courseId,
          lectureIds: exam ? usable.filter((lecture) => chosen.has(lecture.id)).map((lecture) => lecture.id) : [target.lecture.id],
          ...(kind === 'topic' && { topic: text }),
          count,
          mode,
          title: shorten(kind === 'topic' ? `${text} - ${name}` : name),
        },
        replaces,
      ),
    );
  };

  const choose = (ids: Iterable<string>) => {
    setMissing(false);
    setChosen(new Set(ids));
  };
  const allChosen = chosen.size === usable.length;
  return (
    <Dialog title={t(exam ? 'quiz.create.examTitle' : 'quiz.create.title')} onClose={onClose} sheet={phone} wide={exam}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {!exam && (
          <p dir={dirOf(target.lecture.name)} className="-mb-1 line-clamp-2 text-body-lg text-on-surface [overflow-wrap:anywhere] text-align-match-parent">
            {target.lecture.name}
          </p>
        )}
        <fieldset disabled={creating} className="contents">
          {exam ? (
            <Lectures
              lectures={target.lectures}
              chosen={chosen}
              full={chosen.size >= MAX_LECTURES}
              all={allFit ? { on: allChosen, toggle: () => choose(allChosen ? [] : usable.map((lecture) => lecture.id)) } : undefined}
              usable={usable.length}
              missing={missing && !chosen.size}
              onToggle={(id) => {
                const next = new Set(chosen);
                if (!next.delete(id)) next.add(id);
                choose(next);
              }}
            />
          ) : (
            <div className="flex flex-col gap-2">
              <Options
                legend={t('quiz.create.about')}
                hideLegend
                columns="grid-cols-2"
                options={(['whole', 'topic'] as const).map((value) => ({ value, label: t(`quiz.create.${value}`) }))}
                value={about}
                onChange={setAbout}
                // With the arrow keys the focus stays on the choice.
                onPicked={(value) => setPicked(value === 'topic' && !isTouch())}
              />
              {/* Both are always there, in the same place: nothing moves when the choice changes. Inert, not
                  `invisible`: with reduced motion that one ends too late for the focus. */}
              <div className="grid *:col-start-1 *:row-start-1">
                <p inert={about === 'topic'} className={cn('pt-1 text-body-md text-on-surface-variant', about === 'topic' && 'opacity-0')}>{t('quiz.create.wholeHint')}</p>
                <div inert={about === 'whole'} className={cn(about === 'whole' && 'opacity-0')}>
                  {/* Named by the choice above it. */}
                  <TextField
                    ref={topicField}
                    className="[&>label]:sr-only"
                    label={t('quiz.create.topicLabel')}
                    value={topic}
                    maxLength={MAX_TOPIC}
                    dir={topic ? dirOf(topic) : undefined}
                    autoComplete="off"
                    enterKeyHint="go"
                    disabled={creating}
                    {...(missing ? { error: t('quiz.create.topicMissing') } : { hint: t('quiz.create.topicHint') })}
                    onChange={(event) => {
                      setMissing(false);
                      setTopic(event.target.value);
                    }}
                  />
                </div>
              </div>
            </div>
          )}
          <Options
            legend={t('quiz.create.count')}
            columns={exam ? 'grid-cols-6 max-[22rem]:grid-cols-3' : 'grid-cols-4'}
            options={counts.map((value) => ({ value, label: String(value), disabled: value < chosen.size }))}
            value={count}
            onChange={setWanted}
          />
          <Options
            legend={t('quiz.create.mode')}
            columns="grid-cols-3"
            options={MODES.map((value) => ({ value, label: t(`quiz.create.modes.${value}`) }))}
            value={mode}
            onChange={setMode}
          />
        </fieldset>
        {/* Always in sight: a small window scrolls the choices behind it. */}
        <div className="sticky bottom-0 -mx-6 -mb-6 flex flex-col gap-2 border-t border-outline-variant bg-surface px-6 pt-4 pb-2">
          {problem && <Banner tone="error">{t(problemText(problem, exam))}</Banner>}
          <Button type="submit" fullWidth loading={creating} className="min-h-12">
            {t(problem === 'unknown' && exam ? 'quiz.create.anyway' : problem ? 'common.retry' : 'quiz.create.submit')}
          </Button>
          <p role="status" className="min-h-5 text-center text-body-sm text-on-surface-variant">
            {slow ? t('quiz.create.slow') : ''}
          </p>
        </div>
      </form>
    </Dialog>
  );
}

export const problemText = (problem: CreateProblem, exam: boolean) =>
  problem === 'unknown' && exam ? ('quiz.create.problems.unknownExam' as const) : (`quiz.create.problems.${problem}` as const);

interface OptionsProps<T> {
  legend: string;
  hideLegend?: boolean;
  columns: string;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  value: T;
  onChange: (value: T) => void;
  onPicked?: (value: T) => void;
}

/** One choice of a few, all in sight. Native radio buttons, so the arrow keys work. */
function Options<T extends string | number>({ legend, hideLegend, columns, options, value, onChange, onPicked }: OptionsProps<T>) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className={cn('mb-1.5 text-label-md text-on-surface', hideLegend && 'sr-only')}>{legend}</legend>
      <div className={cn('grid gap-2', columns)}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <label
              key={option.value}
              // A press, not the click that the arrow keys make.
              onClick={(event) => event.detail > 0 && onPicked?.(option.value)}
              className={cn(
                'focus-ring-within relative flex min-h-11 items-center justify-center rounded-md border px-2 py-1.5 text-center text-label-lg transition-colors duration-(--motion-state) ease-state',
                option.disabled ? 'cursor-not-allowed border-outline-variant text-on-surface-variant opacity-50' : 'cursor-pointer',
                selected ? 'border-primary bg-primary-container text-on-primary-container' : !option.disabled && 'border-outline bg-surface text-on-surface hover:bg-surface-container-low',
              )}
            >
              <input
                type="radio"
                className="sr-only scroll-my-32" // not behind the button at the bottom
                name={name}
                checked={selected}
                disabled={option.disabled}
                onChange={() => onChange(option.value)}
              />
              {option.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

interface LecturesProps {
  lectures: QuizLecture[];
  chosen: ReadonlySet<string>;
  usable: number;
  /** No more can be chosen. */
  full: boolean;
  all?: { on: boolean; toggle: () => void };
  missing: boolean;
  onToggle: (id: string) => void;
}

function Lectures({ lectures, chosen, usable, full, all, missing, onToggle }: LecturesProps) {
  const { t } = useTranslation();
  const statusId = useId();
  return (
    <fieldset aria-describedby={statusId} className="min-w-0">
      <legend className="sr-only">{t('quiz.create.lectures')}</legend>
      <div className="mb-1.5 flex min-h-9 items-center justify-between gap-3">
        <span aria-hidden="true" className="text-label-md text-on-surface">
          {t('quiz.create.lectures')}
        </span>
        {all && (
          <Button variant="ghost" size="sm" className="-me-3 min-h-9" onClick={all.toggle}>
            {t(all.on ? 'quiz.create.none' : 'quiz.create.all')}
          </Button>
        )}
      </div>
      <ul className="max-h-[15.5rem] divide-y divide-outline-variant overflow-y-auto rounded-md border border-outline-variant short:max-h-[9.5rem]">
        {lectures.map((lecture) => {
          const off = !!lecture.reason || (full && !chosen.has(lecture.id));
          return (
            <li key={lecture.id}>
              <Checkbox
                className="min-h-11 w-full px-3 py-2"
                checked={chosen.has(lecture.id)}
                disabled={off}
                onChange={() => onToggle(lecture.id)}
                aria-describedby={lecture.reason && `${statusId}-${lecture.id}`}
                label={
                  <bdi dir={dirOf(lecture.name)} className="min-w-0 [overflow-wrap:anywhere] text-align-match-parent">
                    {lecture.name}
                  </bdi>
                }
              />
              {/* Outside the label: it is not dimmed with it. */}
              {lecture.reason && (
                <p id={`${statusId}-${lecture.id}`} className="-mt-2 pb-2 ps-[2.625rem] pe-3 text-body-sm text-on-surface-variant">
                  {t(`quiz.create.reasons.${lecture.reason}`)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p id={statusId} role={missing ? 'alert' : undefined} className={cn('mt-1.5 text-body-sm', missing ? 'text-error' : 'text-on-surface-variant')}>
        {missing ? t('quiz.create.lecturesMissing') : full && usable > MAX_LECTURES ? t('quiz.create.full', { max: MAX_LECTURES }) : t('quiz.create.chosen', { chosen: chosen.size, total: usable })}
      </p>
    </fieldset>
  );
}
