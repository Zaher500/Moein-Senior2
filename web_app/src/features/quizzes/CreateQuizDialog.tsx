import { useTranslation } from 'react-i18next';
import { Dialog } from '../../shared/ui/Dialog';
import { CreateQuizForm, type QuizFormStart, type QuizTarget } from './CreateQuizForm';

/** The form on a lecture or course page, where it is known what the quiz is about. */
export function CreateQuizDialog({ onClose, ...form }: { target: QuizTarget; onClose: () => void } & QuizFormStart) {
  const { t } = useTranslation();
  const exam = form.target.kind === 'exam';
  return (
    <Dialog title={t(exam ? 'quiz.create.examTitle' : 'quiz.create.title')} onClose={onClose} wide={exam}>
      <CreateQuizForm {...form} onClose={onClose} />
    </Dialog>
  );
}
