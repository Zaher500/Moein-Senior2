import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '../../shared/ui/Button';
import { Menu, type MenuItem } from '../../shared/ui/Menu';
import { NameText } from '../../shared/ui/NameText';
import { useToast } from '../../shared/ui/Toast';
import { CourseFormDialog } from '../courses/coursesChunk';
import { createCourse, deleteCourse, editCourse, useRefreshCourses, useStudentCourses, type AdminCourse } from './courseApi';
import { DeleteQuestion, useSaying } from './courseParts';
import { CARD_CLASS, Loaded } from './parts';
import { useCan } from './permissions';

type Open = { kind: 'add' } | { kind: 'edit' | 'delete'; course: AdminCourse } | null;

/** The courses on the page of a student. They come from another service: without it the rest of the page works. */
export function StudentCourses({ studentId, from }: { studentId: string; from?: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const toast = useToast();
  const saying = useSaying();
  const refresh = useRefreshCourses();
  const query = useStudentCourses(studentId);
  const [open, setOpen] = useState<Open>(null);
  if (!can('VIEW_COURSES')) return null;
  const close = () => setOpen(null);
  const said = (key: 'courses.form.created' | 'courses.form.updated' | 'courses.delete.done', name: string) => {
    close();
    toast.show({ tone: 'success', message: t(key, { name }) });
  };
  return (
    <section aria-labelledby="student-courses" className="flex flex-col gap-3">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
        <h3 id="student-courses" className="font-headline text-headline-sm text-on-surface">
          {t('admin.courses')}
        </h3>
        {can('CREATE_COURSES') && query.data && (
          <Button variant="secondary" icon="add" onClick={() => setOpen({ kind: 'add' })} className="min-h-11">
            {t('courses.add')}
          </Button>
        )}
      </div>
      <Loaded query={query} can down={t('adminPanel.courses.down')}>
        {query.data?.length ? (
          <ul aria-labelledby="student-courses" className={`${CARD_CLASS} divide-y divide-outline-variant`}>
            {query.data.map((course) => (
              <CourseRow
                key={course.course_id}
                course={course}
                from={from}
                items={[
                  ...(can('EDIT_COURSES') ? [{ label: t('courses.card.edit'), icon: 'edit', onSelect: () => setOpen({ kind: 'edit', course }) } as const] : []),
                  ...(can('DELETE_COURSES') ? [{ label: t('courses.card.delete'), icon: 'delete', onSelect: () => setOpen({ kind: 'delete', course }), danger: true } as const] : []),
                ]}
              />
            ))}
          </ul>
        ) : (
          <p className={`${CARD_CLASS} px-4 py-8 text-center text-body-md text-on-surface-variant sm:px-6`}>{t('adminPanel.courses.none')}</p>
        )}
      </Loaded>
      {open?.kind === 'add' && can('CREATE_COURSES') && (
        <CourseFormDialog save={saying(async (input) => (await createCourse(studentId, input), refresh.all()))} onClose={close} onSaved={(name) => said('courses.form.created', name)} />
      )}
      {open?.kind === 'edit' && can('EDIT_COURSES') && (
        <CourseFormDialog
          course={open.course}
          save={saying(async (input) => (await editCourse(open.course.course_id, input), refresh.all()))}
          onClose={close}
          onSaved={(name) => said('courses.form.updated', name)}
        />
      )}
      {open?.kind === 'delete' && (
        <DeleteQuestion
          name={open.course.course_name}
          body={t('adminPanel.courses.deleteCourse')}
          send={() => deleteCourse(open.course.course_id)}
          onDeleted={() => {
            void refresh.withoutCourse(open.course);
            said('courses.delete.done', open.course.course_name);
          }}
          onClose={close}
        />
      )}
    </section>
  );
}

/** The whole row opens the course: the link is stretched over it, under the menu. */
function CourseRow({ course, from, items }: { course: AdminCourse; from?: string; items: MenuItem[] }) {
  const { t } = useTranslation();
  const { course_id: id, student_id: studentId, course_name: name, course_teacher: teacher } = course;
  return (
    <li className="group relative flex items-center gap-3 py-3.5 ps-4 pe-2 transition-colors duration-(--motion-state) hover:bg-surface-container-low sm:ps-6 sm:pe-4">
      <div className="min-w-0 flex-1">
        <Link
          to={`/admin/students/${studentId}/courses/${id}`}
          state={{ from }}
          className="flex max-w-full text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) group-hover:text-primary focus-visible:outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
        >
          <NameText>{name}</NameText>
        </Link>
        <p className="text-body-sm text-on-surface-variant [overflow-wrap:anywhere]">
          {teacher && <><bdi>{teacher}</bdi> · </>}
          <span>{t('courses.lectureCount', { count: course.lecture_count })}</span>
        </p>
      </div>
      {items.length > 0 && <Menu label={t('common.optionsFor', { name })} items={items} />}
    </li>
  );
}
