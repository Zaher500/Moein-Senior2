import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError, describeFieldMessage, type ErrorText } from '../../shared/api/messages';
import { forgetKept, useKept } from '../../shared/lib/kept';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { TextField } from '../../shared/ui/TextField';
import type { CourseInput, CourseSummary } from './api';
import { COURSE_NAME_MAX, COURSE_TEACHER_MAX } from './limits';
import { useCreateCourse, useUpdateCourse } from './queries';

type Field = 'course_name' | 'course_teacher';

interface CourseFormDialogProps {
  /** Edit this course; create a new one when absent. */
  course?: Pick<CourseSummary, 'course_id' | 'course_name' | 'course_teacher'>;
  onClose: () => void;
  /** After the server accepted the change (the dialog is closed by the parent). */
  onSaved: (courseName: string) => void;
  /** Saves in another way (the admin panel). Without it: one of the student's own courses. */
  save?: (input: CourseInput) => Promise<unknown>;
}

/** Create or edit a course. Errors stay inside the dialog. Render only while open. */
export function CourseFormDialog({ course, onClose, onSaved, save }: CourseFormDialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const create = useCreateCourse();
  const update = useUpdateCourse();
  const other = useMutation({ mutationFn: async (input: CourseInput) => save?.(input) });
  const mutation = save ? other : course ? update : create;

  const kept = `course:${course?.course_id ?? 'new'}:`;
  const [name, setName] = useKept(`${kept}name`, course?.course_name ?? '');
  const [teacher, setTeacher] = useKept(`${kept}teacher`, course?.course_teacher ?? '');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, ErrorText>>>({});
  const [formError, setFormError] = useState<ErrorText | null>(null);

  const validate = (input: { course_name: string; course_teacher: string }) => {
    const errors: Partial<Record<Field, ErrorText>> = {};
    if (!input.course_name) errors.course_name = { key: 'errors.required' };
    else if (input.course_name.length > COURSE_NAME_MAX) errors.course_name = { key: 'errors.tooLong', params: { max: COURSE_NAME_MAX } };
    if (input.course_teacher.length > COURSE_TEACHER_MAX) {
      errors.course_teacher = { key: 'errors.tooLong', params: { max: COURSE_TEACHER_MAX } };
    }
    return errors;
  };

  const cancel = () => {
    forgetKept(kept);
    onClose();
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const input = { course_name: name.trim(), course_teacher: teacher.trim() };
    const errors = validate(input);
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) return;

    if (course && input.course_name === course.course_name && input.course_teacher === (course.course_teacher ?? '')) {
      cancel(); // nothing changed
      return;
    }

    const onError = (error: unknown) => {
      const fromServer: Partial<Record<Field, ErrorText>> = {};
      if (isApiError(error)) {
        for (const field of ['course_name', 'course_teacher'] as const) {
          const message = error.fieldErrors[field]?.[0];
          if (message) fromServer[field] = describeFieldMessage(message, field);
        }
      }
      setFieldErrors(fromServer);
      if (Object.keys(fromServer).length === 0) setFormError(describeError(error));
    };
    const onSuccess = () => {
      forgetKept(kept);
      onSaved(input.course_name);
    };

    if (save) other.mutate(input, { onSuccess, onError });
    else if (course) update.mutate({ courseId: course.course_id, input }, { onSuccess, onError });
    else create.mutate(input, { onSuccess, onError });
  };

  const busy = mutation.isPending;
  const fieldError = (field: Field) => (fieldErrors[field] ? errorText(fieldErrors[field]) : undefined);

  return (
    <Dialog title={t(course ? 'courses.form.editTitle' : 'courses.form.createTitle')} onClose={onClose} busy={busy}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {formError && <Banner tone="error">{errorText(formError)}</Banner>}
        <TextField
          label={t('courses.form.name')}
          placeholder={t('courses.form.namePlaceholder')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setFieldErrors((errors) => ({ ...errors, course_name: undefined }));
          }}
          maxLength={COURSE_NAME_MAX}
          required
          autoComplete="off"
          readOnly={busy} // not disabled: disabling would drop focus to the page
          error={fieldError('course_name')}
          data-autofocus
        />
        <TextField
          label={t('courses.form.teacher')}
          optionalText={t('common.optional')}
          placeholder={t('courses.form.teacherPlaceholder')}
          value={teacher}
          onChange={(e) => {
            setTeacher(e.target.value);
            setFieldErrors((errors) => ({ ...errors, course_teacher: undefined }));
          }}
          maxLength={COURSE_TEACHER_MAX}
          autoComplete="off"
          readOnly={busy}
          error={fieldError('course_teacher')}
        />
        <DialogActions>
          <Button variant="secondary" onClick={cancel} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={busy}>
            {t(course ? 'courses.form.editSubmit' : 'courses.form.createSubmit')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
