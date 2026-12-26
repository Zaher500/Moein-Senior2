import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { useToast } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import type { QuizFormStart, QuizLecture } from '../quizzes/CreateQuizDialog';
import type { QuizFormState } from '../quizzes/PreparingPage';
import type { QuizRow } from '../quizzes/quizLists';
import type { CourseLecture } from './api';
import { fileKind } from './lectureFiles';

// Quizzes on the lecture and course pages. The form's code comes when it is about to be opened, and the
// lists after the page itself: when they cannot come the page stays as it is.

type Parts = typeof import('../quizzes/quizzesChunk');
let parts: Parts | null = null;
const loadParts = async () => (parts ??= await import('../quizzes/quizzesChunk'));
export const preloadQuizzes = () => void loadParts().catch(() => {});

/** Null until it is loaded. */
export function useQuizParts(wanted: boolean): Parts | null {
  const [loaded, setLoaded] = useState(parts);
  useEffect(() => {
    if (!wanted || loaded) return;
    let here = true;
    loadParts().then(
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
  return ['pdf', 'docx'].includes(fileKind(lecture.filename)) ? undefined : 'fileType';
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
  const loaded = useQuizParts(!!start);
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    try {
      await loadParts();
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
  const { user } = useCurrentUser();
  const ofLecture = 'lectureId' in target;
  const id = ofLecture ? target.lectureId : target.courseId;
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
  const query = useQuery({
    queryKey: ofLecture ? queryKeys.quizzes.ofLecture(id) : queryKeys.quizzes.ofCourse(id),
    queryFn: async ({ signal }) => {
      const lists = await import('../quizzes/quizLists');
      return ofLecture ? lists.loadLectureQuizzes(user.user_id, id, signal) : lists.loadCourseQuizzes(user.user_id, id, signal);
    },
    enabled: enabled && drawn,
    staleTime: 0, // a quiz may have been answered since
    retry: 1,
    refetchInterval: ({ state }) => (state.data?.some((row: QuizRow) => row.state.kind === 'preparing' && Date.now() - Date.parse(row.createdAt ?? '') < HOUR_MS) ? CHECK_MS : false),
  });
  return { rows: query.data ?? [] };
}
