import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';
import type { ReviewItem } from './attemptResult';
import { DONT_KNOW, TRUE } from './choices';
import { CARD_CLASS, Heading } from './QuizFrame';
import { QuizText } from './QuizText';

type Outcome = ReviewItem['outcome'];

const CHIP: Record<Outcome, { icon: IconName; className: string }> = {
  right: { icon: 'checkCircle', className: 'bg-success-container text-on-success-container' },
  wrong: { icon: 'close', className: 'bg-error-container text-on-error-container' },
  dontKnow: { icon: 'quiz', className: 'bg-surface-container-high text-on-surface' },
  unanswered: { icon: 'info', className: 'bg-surface-container-high text-on-surface' },
};

/** Every question of the attempt with its answer and the explanation, and what to show of them. */
export function ReviewList({ items }: { items: ReviewItem[] }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<'all' | 'wrong' | 'dontKnow' | 'unanswered'>('all');
  const numbered = items.map((item, i) => ({ item, number: i + 1, outcome: item.outcome }));
  const count = (outcome: Outcome) => numbered.filter((row) => row.outcome === outcome).length;
  const options = [
    { value: 'all' as const, label: t('quiz.result.filterAll', { count: items.length }), count: items.length },
    { value: 'wrong' as const, label: t('quiz.result.filterWrong', { count: count('wrong') }), count: count('wrong') },
    { value: 'dontKnow' as const, label: t('quiz.result.filterDontKnow', { count: count('dontKnow') }), count: count('dontKnow') },
    { value: 'unanswered' as const, label: t('quiz.result.filterUnanswered', { count: count('unanswered') }), count: count('unanswered') },
  ].filter((option) => option.count > 0);
  const shown = numbered.filter((row) => filter === 'all' || row.outcome === filter);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Heading>{t('quiz.result.review')}</Heading>
        {options.length > 1 && <SegmentedControl hideLegend legend={t('quiz.result.filter')} options={options} value={filter} onChange={setFilter} />}
      </div>
      <ol key={filter} className={cn('flex flex-col gap-4', filter !== 'all' && 'quiz-filtered')}>
        {shown.map(({ item, number, outcome }) => (
          <li key={item.id} className={cn(CARD_CLASS, 'flex flex-col gap-4 p-4 sm:p-6')}>
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-label-lg text-on-surface-variant">{t('quiz.result.question', { number })}</h4>
              <span className={cn('inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-label-md', CHIP[outcome].className)}>
                <Icon name={CHIP[outcome].icon} size={16} />
                {t(`quiz.result.${outcome}`)}
              </span>
            </div>
            <QuizText className="font-headline text-body-lg font-semibold text-on-surface">{item.text}</QuizText>
            <dl className="flex flex-col gap-2">
              {outcome !== 'dontKnow' && item.selected !== null && <Answer item={item} answer={item.selected} label={t('quiz.result.yourAnswer')} className={outcome === 'right' ? 'border-success' : 'border-error'} />}
              {outcome !== 'right' && <Answer item={item} answer={item.correct} label={t('quiz.result.correctAnswer')} className="border-success" />}
            </dl>
            {item.explanation && (
              <div className="flex items-start gap-2.5 rounded-sm bg-surface-container-low p-3.5 text-body-md text-on-surface">
                <Icon name="lightbulb" size={18} className="mt-0.75 text-on-surface-variant" />
                <div className="min-w-0 flex-1">
                  <span className="sr-only">{t('quiz.result.explanation')}: </span>
                  <QuizText>{item.explanation}</QuizText>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Answer({ item, answer, label, className }: { item: ReviewItem; answer: string; label: string; className: string }) {
  const { t } = useTranslation();
  const same = (value: string) => answer.trim().toLowerCase() === value.toLowerCase();
  const text = item.type === 'TRUE_FALSE' && !same(DONT_KNOW) ? t(same(TRUE) ? 'quiz.answers.true' : 'quiz.answers.false') : answer;
  return (
    <div className={cn('border-s-2 ps-3', className)}>
      <dt className="text-label-md text-on-surface-variant">{label}</dt>
      <dd className="text-body-lg text-on-surface">
        <QuizText>{text}</QuizText>
      </dd>
    </div>
  );
}
