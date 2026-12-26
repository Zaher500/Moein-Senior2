import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import type { Quiz } from './api';
import { readChoices } from './deviceStorage';

/** A quiz that was just created: its page says "being prepared" from its first frame, and asks the server meanwhile. */
export function showPreparing(queryClient: QueryClient, userId: string, { quizId, ready }: { quizId: string; ready?: true }) {
  const choices = readChoices(userId, quizId);
  const key = queryKeys.quizzes.detail(quizId);
  if (choices && !ready && !queryClient.getQueryData(key)) {
    queryClient.setQueryData<Quiz>(key, {
      quiz_id: quizId,
      lecture_id: choices.kind === 'exam' ? null : choices.lectureIds[0],
      course_id: choices.courseId,
      title: choices.title,
      status: 'PENDING',
      questions: [],
      source: choices.kind === 'exam' ? 'EXAM' : choices.kind === 'topic' ? 'SCOPE' : 'EXISTING',
      num_questions: choices.count,
      created_at: new Date().toISOString(),
      error: null,
    });
  }
  void queryClient.invalidateQueries({ queryKey: key });
}
