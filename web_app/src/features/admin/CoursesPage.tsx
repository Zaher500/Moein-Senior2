import { useTranslation } from 'react-i18next';
import { Icon } from '../../shared/ui/Icon';
import { COURSES_PAGE } from './courses';
import { CARD_CLASS, PAGE_CLASS } from './parts';

/** /admin/courses */
export function CoursesPage() {
  return COURSES_PAGE ? <COURSES_PAGE /> : <ComingSoon />;
}

function ComingSoon() {
  const { t } = useTranslation();
  return (
    <div className={PAGE_CLASS}>
      <section className={`${CARD_CLASS} flex flex-col items-center gap-3 px-4 py-14 text-center`}>
        <span className="flex size-14 items-center justify-center rounded-md bg-primary-container text-on-primary-container">
          <Icon name="libraryBooks" size={28} />
        </span>
        <h2 className="font-headline text-headline-sm text-on-surface">{t('adminPanel.courses.title')}</h2>
        <p className="text-body-md text-on-surface-variant">{t('adminPanel.courses.text')}</p>
      </section>
    </div>
  );
}
