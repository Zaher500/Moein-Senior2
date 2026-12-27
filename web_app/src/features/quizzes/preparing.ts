import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import type { Quiz } from './api';
import { SOURCES } from './create';
import { readChoices } from './deviceStorage';

/** A quiz that was just created: its page says "being prepared" from its first frame, and asks the server meanwhile. */
export function showPreparing(queryClient: QueryClient, userId: string, { quizId, kept }: { quizId: string; kept?: Quiz['status'] }) {
  const choices = readChoices(userId, quizId);
  const key = queryKeys.quizzes.detail(quizId);
  // Its page says so at once, instead of offering to create it again for one more moment.
  if (kept === 'PROCESSING') queryClient.setQueryData<Quiz>(key, (quiz) => quiz && { ...quiz, status: kept });
  if (choices && !kept && !queryClient.getQueryData(key)) {
    queryClient.setQueryData<Quiz>(key, {
      quiz_id: quizId,
      lecture_id: choices.kind === 'exam' ? null : (choices.lectureIds[0] ?? null),
      course_id: choices.courseId,
      title: choices.title,
      status: 'PENDING',
      questions: [],
      source: SOURCES[choices.kind],
      num_questions: choices.count,
      created_at: new Date().toISOString(),
      error_code: null,
    });
  }
  void queryClient.invalidateQueries({ queryKey: key });
}
