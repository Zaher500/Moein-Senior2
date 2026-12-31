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
import type { CourseLecture } from './api';
import { LECTURE_NAME_MAX } from './limits';
import { useRenameLecture } from './queries';
import { sameName } from './names';

interface RenameLectureDialogProps {
  courseId: string;
  lecture: Pick<CourseLecture, 'lecture_id' | 'lecture_name'>;
  /** Names of the other lectures in the course (duplicates are refused, ignoring case). */
  otherNames: readonly string[];
  onClose: () => void;
  onRenamed: (name: string) => void;
  /** Saves in another way (the admin panel). Without it: one of the student's own lectures. */
  save?: (name: string) => Promise<unknown>;
}

/**
 * Rename a lecture. Trimmed, 1–200 characters, not the current name and not another lecture's
 * name (the backend refuses both; checking here gives the message before a request).
 */
export function RenameLectureDialog({ courseId, lecture, otherNames, onClose, onRenamed, save }: RenameLectureDialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const own = useRenameLecture(courseId);
  const other = useMutation({ mutationFn: async ({ name }: { lectureId: string; name: string }) => save?.(name) });
  const rename = save ? other : own;
  const kept = `rename:${lecture.lecture_id}`;
  const [name, setName] = useKept(kept, lecture.lecture_name);
  const [fieldError, setFieldError] = useState<ErrorText | null>(null);
  const [formError, setFormError] = useState<ErrorText | null>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    setFormError(null);
    let error: ErrorText | null = null;
    if (!value) error = { key: 'errors.required' };
    else if (value.length > LECTURE_NAME_MAX) error = { key: 'errors.tooLong', params: { max: LECTURE_NAME_MAX } };
    else if (value === lecture.lecture_name) error = { key: 'errors.lectureNameSame' };
    else if (otherNames.some((other) => sameName(other, value))) error = { key: 'errors.lectureNameTaken' };
    setFieldError(error);
    if (error) return;

    rename.mutate(
      { lectureId: lecture.lecture_id, name: value },
      {
        onSuccess: () => {
          forgetKept(kept);
          onRenamed(value);
        },
        onError: (failure) => {
          // Name errors (same name, taken: e.g. renamed in another tab) belong under the field.
          if (isApiError(failure) && failure.status === 400) setFieldError(describeFieldMessage(failure.message));
          else setFormError(describeError(failure));
        },
      },
    );
  };

  const busy = rename.isPending;
  return (
    <Dialog title={t('lectures.rename.title')} onClose={onClose} busy={busy}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {formError && <Banner tone="error">{errorText(formError)}</Banner>}
        <TextField
          label={t('lectures.rename.name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setFieldError(null);
          }}
          maxLength={LECTURE_NAME_MAX}
          required
          autoComplete="off"
          readOnly={busy}
          error={fieldError ? errorText(fieldError) : undefined}
          data-autofocus
        />
        <DialogActions>
          <Button
            variant="secondary"
            onClick={() => {
              forgetKept(kept);
              onClose();
            }}
            disabled={busy}
          >
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={busy}>
            {t('lectures.rename.submit')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
