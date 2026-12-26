import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { hiddenIds, watchDeletes } from '../../shared/undo/deleteQueue';
import { useToast } from '../../shared/ui/Toast';
import type { QuizFormStart, QuizLecture } from '../quizzes/CreateQuizForm';
import { canQuiz } from '../quizzes/fileTypes';
import type { QuizFormState } from '../quizzes/PreparingPage';
import type { QuizRow } from '../quizzes/quizLists';
import type { CourseLecture } from './api';
import { fileKind } from './lectureFiles';

// Quizzes on the lecture and course pages. The form's code comes when it is about to be opened, and the
// lists after the page itself: when they cannot come the page stays as it is.

export type QuizParts = typeof import('../quizzes/quizzesChunk');
let parts: QuizParts | null = null;
export const loadQuizParts = async () => (parts ??= await import('../quizzes/quizzesChunk'));
type Forms = Awaited<ReturnType<QuizParts['loadForms']>>;
let forms: Forms | null = null;
const loadForms = async () => (forms ??= await (await loadQuizParts()).loadForms());
export const preloadQuizzes = () => void loadForms().catch(() => {});

/** Null until it is loaded. */
function useForms(wanted: boolean): Forms | null {
  const [loaded, setLoaded] = useState(forms);
  useEffect(() => {
    if (!wanted || loaded) return;
    let here = true;
    loadForms().then(
      (all) => here && setLoaded(all),
      () => {}, // the next visit
    );
    return () => {
      here = false;
    };
  }, [wanted, loaded]);
  return loaded;
}

/** Can a quiz be made from this lecture? If not, why. */
export function quizReason(lecture: Pick<CourseLecture, 'filename' | 'has_file' | 'file_exists'>): QuizLecture['reason'] {
  if (!lecture.has_file || !lecture.file_exists) return 'noFile';
  return canQuiz(fileKind(lecture.filename)) ? undefined : 'fileType';
}

/** The form asked for by the page of a quiz ("Change the choices"). Used once: Back does not open it again. */
export function useQuizStart(): QuizFormStart | undefined {
  const { state, pathname } = useLocation();
  const navigate = useNavigate();
  const asked = (state as QuizFormState | null)?.createQuiz;
  const [start] = useState(asked);
  useEffect(() => {
    if (asked) void navigate(pathname, { replace: true, state: null });
  }, [asked, pathname, navigate]);
  return start;
}

/** The form: `start` is set while it is open. Its code is loaded first; `opening` meanwhile. */
export function useQuizForm(given: QuizFormStart | undefined) {
  const { t } = useTranslation();
  const toast = useToast();
  const [start, setStart] = useState<QuizFormStart | null>(given ?? null);
  const loaded = useForms(!!start);
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    try {
      await loadForms();
      setStart({});
    } catch {
      toast.show({ tone: 'error', message: t('lecture.quiz.openFailed') });
    }
    setOpening(false);
  };
  return { open, opening, close: () => setStart(null), start, Form: start && loaded ? loaded.CreateQuizDialog : null };
}

const CHECK_MS = 15_000;
const HOUR_MS = 3_600_000;

/** `courseId`: the quizzes from several lectures of it. Quiet: while loading, or without an answer, there are simply none. */
export function useQuizRows(target: { lectureId: string } | { courseId: string }, enabled: boolean) {
  // Only once the page itself is on the screen: the list must not slow it down.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!enabled || drawn) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setDrawn(true), 100);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [enabled, drawn]);
  const lectureId = 'lectureId' in target ? target.lectureId : null;
  const courseId = 'courseId' in target ? target.courseId : null;
  // All of the student's quizzes, once for every page that shows some of them.
  const query = useQuery({
    queryKey: queryKeys.quizzes.rows(),
    queryFn: async ({ signal }) => (await import('../quizzes/quizLists')).loadAllRows(signal),
    select: useCallback((rows: QuizRow[]) => rows.filter((row) => (lectureId ? row.lectureId === lectureId : row.source === 'EXAM' && row.courseId === courseId)), [lectureId, courseId]),
    enabled: enabled && drawn,
    staleTime: 0, // a quiz may have been answered since
    retry: 1,
    refetchInterval: ({ state }) => (state.data?.some((row) => row.state.kind === 'preparing' && Date.now() - Date.parse(row.createdAt ?? '') < HOUR_MS) ? CHECK_MS : false),
  });
  // Those that wait for their delete are not shown.
  const hidden = useSyncExternalStore(watchDeletes, hiddenIds);
  return { rows: (query.data ?? []).filter((row) => !hidden.includes(row.quizId)) };
}
