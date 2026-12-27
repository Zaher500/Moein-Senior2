import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { cn } from '../../shared/lib/cn';
import { forgetKept, useKept } from '../../shared/lib/kept';
import { dirOf } from '../../shared/lib/textDirection';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Checkbox } from '../../shared/ui/Checkbox';
import { FileDrop } from '../../shared/ui/FileDrop';
import { TextField } from '../../shared/ui/TextField';
import { Icon } from '../../shared/ui/Icon';
import { useToast } from '../../shared/ui/Toast';
import { Leaving, showUploadToast, useLeaving } from '../../shared/ui/UploadStatus';
import { useCurrentUser } from '../auth/guards';
import type { QuizChoices, QuizMode } from './api';
import { createQuiz, fileProgress, runningCreation, type CreateOutcome, type CreateProblem } from './create';
import { showPreparing } from './preparing';
import type { FromState } from './QuizFrame';
import { ACCEPT, MAX_FILE_MB, refusedType, typeNames, type lectureReason } from './fileTypes';
import { SendingFile } from './SendingFile';
import { isFinal, saysWayOn, type ProblemKey } from './problems';
import { useProblemText } from './useProblemText';

export interface QuizLecture {
  id: string;
  name: string;
  /** Why no quiz can be made from it. */
  reason?: ReturnType<typeof lectureReason>;
}
/** What the form was opened for: one lecture, a course (a quiz from several of its lectures), or a file. */
export type QuizTarget = { kind: 'file' } | { kind: 'lecture'; courseId: string; lecture: QuizLecture } | { kind: 'exam'; courseId: string; courseName: string; lectures: QuizLecture[] };

/** Opened from the page of a quiz that failed or is late: its choices, and the quiz the new one takes the place of. */
export interface QuizFormStart {
  initial?: Partial<QuizChoices>;
  replaces?: string;
  /** "Quiz me on it", on the progress page. */
  topic?: TopicStart;
}
/** A topic, and where a quiz about it can be made from. */
export interface TopicStart {
  topic: string;
  courseId: string;
  /** Where its questions are from: chosen already, and can be changed to another of `among`. Without it the student chooses first. */
  lectureId?: string;
  among: string[];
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
/** Creations whose end was told: every form that was closed meanwhile hears of it, one of them says so. */
const told = new WeakSet<CreateOutcome>();
/** The toast that shows the file of a form that was closed. */
let hideToast = () => {};

type FileError = 'fileMissing' | 'oneFile' | ProblemKey;
function checkFile(file: File): ProblemKey | null {
  const reason = refusedType(file.name);
  if (reason) return reason;
  if (!file.size) return 'emptyFile';
  return file.size > MAX_FILE_MB * 1024 * 1024 ? 'fileSize' : null;
}

const isTouch = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const shorten = (title: string) => [...title].slice(0, MAX_TITLE).join('');

/** `back`: the way to choose something else, while nothing is being created. `onOtherLecture`: the same for the lecture of a given topic. */
export function CreateQuizForm({ target, initial, replaces, topic: given, back, onOtherLecture, onClose }: { target: QuizTarget; back?: ReactNode; onOtherLecture?: () => void; onClose: () => void } & QuizFormStart) {
  const { t, i18n } = useTranslation();
  const problemText = useProblemText();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const exam = target.kind === 'exam';
  const fromFile = target.kind === 'file';
  const targetId = exam ? target.courseId : fromFile ? 'file' : target.lecture.id;
  const usable = exam ? target.lectures.filter((lecture) => !lecture.reason) : [];
  const allFit = usable.length <= MAX_LECTURES;

  // Opened to change the choices of a quiz: those, not what was left here before. Opened for a topic: what was
  // left here for this one, also with another lecture.
  const kept = given ? `quiz:${given.courseId}:${given.topic}:` : `quiz:${targetId}:`;
  const [about, setAbout] = useKept<'whole' | 'topic'>(`${kept}about`, given || initial?.kind === 'topic' ? 'topic' : 'whole', !!initial);
  const [topic, setTopic] = useKept(`${kept}topic`, given ? [...given.topic].slice(0, MAX_TOPIC).join('') : (initial?.topic ?? ''), !!initial);
  const [chosen, setChosen] = useKept(`${kept}lectures`, () => {
    const before = initial?.lectureIds?.filter((id) => usable.some((lecture) => lecture.id === id)) ?? [];
    return new Set(before.length ? before : allFit ? usable.map((lecture) => lecture.id) : []);
  }, !!initial);
  const counts = exam ? EXAM_COUNTS : LECTURE_COUNTS;
  const [wanted, setWanted] = useKept(`${kept}count`, counts.find((count) => count >= (initial?.count ?? DEFAULT_COUNT)) ?? DEFAULT_COUNT, !!initial);
  const [mode, setMode] = useKept<QuizMode>(`${kept}mode`, initial?.mode ?? 'mixed', !!initial);
  // Every lecture needs a question of its own: a smaller number moves up, and comes back with fewer lectures.
  const count = counts.find((other) => other >= Math.max(wanted, chosen.size)) ?? wanted;

  const [file, setFile] = useKept<File | null>(`${kept}file`, null);
  const [fileError, setFileError] = useState<FileError | null>(null);
  const upload = useSyncExternalStore(fileProgress.subscribe, fileProgress.get);

  const [missing, setMissing] = useState(false);
  const [problem, setProblem] = useState<Exclude<CreateProblem, 'cancelled'> | null>(null);
  const [creating, setCreating] = useState(() => !!runningCreation(targetId));
  const [slow, setSlow] = useState(false);
  const topicField = useRef<HTMLInputElement>(null);
  /** For a given topic: its text is there to read, until it is to be changed. */
  const [editing, setEditing] = useState(false);
  /** Pressed, not chosen with the arrow keys: the caret goes to the topic, once it can be seen. */
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (picked && about === 'topic') topicField.current?.focus();
  }, [picked, about]);
  const mounted = useRef(false);

  const followInToast = useEffectEvent(() => {
    const sending = fromFile && fileProgress.get();
    if (!sending) return;
    const again: QuizFormStart = { initial: { kind: 'file', count, mode } };
    hideToast = showUploadToast(toast, sending, { sending: t('quiz.create.sendingToast'), checking: t('quiz.create.checkingToast') }, { label: t('quiz.watch.show'), onClick: () => void navigate('/quizzes', { state: { createQuiz: again } }) });
  });
  useEffect(() => {
    mounted.current = true;
    openForms.add(targetId);
    if (targetId === 'file') hideToast();
    return () => {
      mounted.current = false;
      openForms.delete(targetId);
      followInToast();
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

  const { pathname, search } = useLocation();
  const fromList: FromState | null = pathname === '/quizzes' ? { from: 'quizzes', search } : null;
  /** The same file would be refused again: another one is asked for, and the other choices stay. */
  const refuseFile = (reason: ProblemKey) => {
    setFile(null);
    setFileError(reason);
  };
  // The check mark stays while the window closes.
  const [sent, setSent] = useState(upload);
  if (upload && upload !== sent) setSent(upload);
  const line = useLeaving(creating && fromFile ? (upload ?? (sent?.get().stage === 'done' ? sent : null)) : null);
  const finish = (outcome: CreateOutcome) => {
    if (fromFile) hideToast();
    void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.lists() });
    if ('quizId' in outcome) forgetKept(kept);
    if (!mounted.current && openForms.has(targetId)) return; // opened again: that one tells
    if (told.has(outcome)) return;
    told.add(outcome);
    if (mounted.current) {
      if ('problem' in outcome) {
        setCreating(false);
        const { problem } = outcome;
        if (fromFile && isFinal(problem)) setFile(null);
        return setProblem(problem === 'cancelled' ? null : problem);
      }
      onClose();
      showPreparing(queryClient, user.user_id, outcome);
      return void navigate(`/quizzes/${outcome.quizId}`, { state: fromList });
    }
    if ('problem' in outcome) {
      if (isFinal(outcome.problem)) forgetKept(`${kept}file`); // not there when the form is opened again
      if (outcome.problem !== 'cancelled') toast.show({ tone: 'error', message: problemText(outcome.problem, target.kind) });
    } else toast.show({ message: t('quiz.create.started'), action: { label: t('quiz.watch.show'), icon: 'quiz', onClick: () => void navigate(`/quizzes/${outcome.quizId}`) } });
  };
  // Closed while it was creating, and opened again: the same creation goes on.
  const join = useEffectEvent(() => void runningCreation(targetId)?.then(finish));
  useEffect(() => join(), []);

  const submit = async () => {
    if (creating) return;
    const text = topic.trim().replace(/\s+/g, ' ');
    if (fromFile && !file) return problem ? undefined : setFileError(fileError ?? 'fileMissing');
    if (exam ? !chosen.size : !fromFile && about === 'topic' && !text) {
      setMissing(true);
      topicField.current?.focus();
      return;
    }
    setProblem(null);
    setCreating(true);
    const common = { count, mode };
    const choices: QuizChoices = exam
      ? { ...common, kind: 'exam', courseId: target.courseId, lectureIds: usable.filter((lecture) => chosen.has(lecture.id)).map((lecture) => lecture.id), title: shorten(target.courseName) }
      : fromFile
        ? { ...common, kind: 'file', courseId: null, lectureIds: [], title: shorten(file!.name.replace(/\.[^.]+$/, '').trim() || file!.name) }
        : about === 'topic'
          ? { ...common, kind: 'topic', topic: text, courseId: target.courseId, lectureIds: [target.lecture.id], title: shorten(`${text} - ${target.lecture.name}`) }
          : { ...common, kind: 'lecture', courseId: target.courseId, lectureIds: [target.lecture.id], title: shorten(target.lecture.name) };
    finish(await createQuiz(user.user_id, choices, { replaces, file: fromFile ? file! : undefined }));
  };

  const choose = (ids: Iterable<string>) => {
    setMissing(false);
    setChosen(new Set(ids));
  };
  /** Some reasons say themselves what to do. */
  const withWayOn = (reason: ProblemKey) => `${problemText(reason, 'file')}${saysWayOn(reason) ? '' : ` ${t('quiz.create.anotherFile')}`}`;
  const allChosen = chosen.size === usable.length;
  const topicInput = (
    <TextField
      ref={topicField}
      className={given ? undefined : '[&>label]:sr-only'}
      label={t('quiz.create.topicLabel')}
      value={topic}
      maxLength={MAX_TOPIC}
      dir={topic ? dirOf(topic) : undefined}
      autoComplete="off"
      enterKeyHint="go"
      disabled={creating}
      {...(missing ? { error: t('quiz.create.topicMissing') } : { hint: given ? undefined : t('quiz.create.topicHint') })}
      onChange={(event) => {
        setMissing(false);
        setTopic(event.target.value);
      }}
    />
  );
  return (
    <>
      {back && (
        <div inert={creating} className={cn('flex flex-col transition-opacity duration-(--motion-state)', creating && 'opacity-40')}>
          {back}
        </div>
      )}
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {target.kind === 'lecture' && !given && (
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
          ) : fromFile ? (
            <FileDrop
              label={t('quiz.create.file')}
              hint={t('quiz.create.fileHint', { types: typeNames(i18n.language), max: MAX_FILE_MB })}
              accept={ACCEPT}
              file={file}
              onChoose={(next) => {
                const reason = next && checkFile(next);
                setProblem(null);
                if (reason) return refuseFile(reason);
                setFile(next);
                setFileError(null);
              }}
              onSeveral={() => setFileError('oneFile')}
              error={fileError && (fileError === 'fileMissing' || fileError === 'oneFile' ? t(`quiz.create.${fileError}`) : withWayOn(fileError))}
              disabled={creating}
            />
          ) : given ? (
            <div className="flex flex-col gap-2">
              {/* As high as the field that takes its place. */}
              <div className="flex min-h-[4.5rem] flex-col">
                {editing ? (
                  topicInput
                ) : (
                  <>
                    <p className="text-label-md text-on-surface-variant">{t('quiz.create.aboutTopic')}</p>
                    <div className="mt-0.5 flex items-start gap-3">
                      <p dir={dirOf(topic)} className="min-w-0 flex-1 pt-1.5 font-headline text-headline-sm text-on-surface [overflow-wrap:anywhere] text-align-match-parent">
                        {topic}
                      </p>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="edit"
                        className="-me-3 min-h-11 shrink-0"
                        aria-label={t('quiz.create.editTopicLabel')}
                        onClick={() => {
                          flushSync(() => setEditing(true));
                          topicField.current?.focus();
                        }}
                      >
                        {t('quiz.create.editTopic')}
                      </Button>
                    </div>
                  </>
                )}
              </div>
              <div className="flex items-start gap-3">
                <p className={cn('line-clamp-2 min-w-0 flex-1 text-body-md text-on-surface-variant [overflow-wrap:anywhere]', onOtherLecture && 'pt-2.5')}>
                  {t('quiz.create.fromLecture')} <bdi>{target.lecture.name}</bdi>
                </p>
                {onOtherLecture && (
                  <Button variant="ghost" size="sm" icon="menuBook" data-first className="-me-3 min-h-11 shrink-0" aria-label={t('quiz.create.otherLectureLabel')} onClick={onOtherLecture}>
                    {t('quiz.create.otherLecture')}
                  </Button>
                )}
              </div>
            </div>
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
                  {/* Named by the choice above it, so its own name is not shown. */}
                  {topicInput}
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
          {problem && !fromFile && <Banner tone="error">{problemText(problem, target.kind)}</Banner>}
          {/* The bar fades away where it was, and the button is back in the same place. */}
          <div className="grid *:col-start-1 *:row-start-1">
            {line.shown && (
              <Leaving leaving={line.leaving}>
                <SendingFile progress={line.shown} />
              </Leaving>
            )}
            {(!line.shown || line.leaving) && (
              <Button type="submit" fullWidth loading={creating} className={cn('min-h-12', line.leaving && 'content-enter-after')}>
                {t(problem && !isFinal(problem) ? 'common.retry' : 'quiz.create.submit')}
              </Button>
            )}
          </div>
          {/* Room for two lines, so a message about the file moves nothing. */}
          <div className={cn('flex justify-center text-center text-body-sm', fromFile ? 'min-h-10' : 'min-h-5')}>
            {problem && fromFile ? (
              <p role="alert" className="content-enter flex items-start gap-1.5 text-start text-error">
                <Icon name="error" size={18} className="mt-px" />
                <span>{isFinal(problem) ? withWayOn(problem as ProblemKey) : problemText(problem, 'file')}</span>
              </p>
            ) : (
              <p role="status" className="text-on-surface-variant">
                {slow ? t(fromFile ? 'quiz.create.slowFile' : 'quiz.create.slow') : ''}
              </p>
            )}
          </div>
        </div>
      </form>
    </>
  );
}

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
  const { t, i18n } = useTranslation();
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
                  {t(`quiz.create.reasons.${lecture.reason}`, { types: typeNames(i18n.language) })}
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
