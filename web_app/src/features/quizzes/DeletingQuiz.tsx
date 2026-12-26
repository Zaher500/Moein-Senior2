import { useTranslation } from 'react-i18next';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { quizDeletes, type PendingQuizDelete } from './quizDeletes';
import { OriginLink, QUIZ_PAGE_CLASS } from './QuizFrame';

/** The page of a quiz (or of its result) that is waiting for its delete: only that, with Undo. */
export function DeletingQuiz({ item: { quizId, name } }: { item: PendingQuizDelete }) {
  const { t } = useTranslation();
  const undoable = quizDeletes.isUndoable(quizId);
  return (
    <div className={QUIZ_PAGE_CLASS}>
      <OriginLink origin={undefined} />
      <Banner
        tone="warning"
        action={
          undoable && (
            <Button variant="secondary" size="sm" icon="undo" onClick={() => quizDeletes.undo(quizId)}>
              {t('lectures.delete.undo')}
            </Button>
          )
        }
      >
        <p className="font-medium [overflow-wrap:anywhere]">{t('quiz.delete.pending', { name })}</p>
        <p>{t(undoable ? 'lecture.deleting.undoable' : 'lecture.deleting.tooLate')}</p>
      </Banner>
    </div>
  );
}
