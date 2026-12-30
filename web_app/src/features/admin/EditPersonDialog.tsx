import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../shared/api/errors';
import { Banner } from '../../shared/ui/Banner';
import { checkAccount, focusFirstError, serverErrors, type AccountErrors } from '../auth/accountRules';
import { ProfileInput, type ProfileField } from '../auth/ProfileFields';
import { EditDialog, useSavedToast } from '../settings/settingsChunk';
import type { PersonChanges } from './api';
import { useProblemText } from './parts';

const FORM = 'person';

interface EditPersonDialogProps {
  title: string;
  /** What is saved now, of the fields that can be changed. */
  saved: PersonChanges;
  hints?: Partial<Record<ProfileField, string>>;
  send: (changes: PersonChanges) => Promise<unknown>;
  onSaved: (changes: PersonChanges) => void;
  onFailed?: (error: unknown) => void;
  onClose: () => void;
}

/** A student's or an admin's data. Only what is different is sent. */
export function EditPersonDialog({ title, saved, hints, send, onSaved, onFailed, onClose }: EditPersonDialogProps) {
  const { t } = useTranslation();
  const problem = useProblemText();
  const toast = useSavedToast();
  const [before] = useState(saved);
  const fields = Object.keys(before) as ProfileField[];
  const [typed, setTyped] = useState(before);
  const [errors, setErrors] = useState<AccountErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const changes: PersonChanges = Object.fromEntries(fields.map((field) => [field, typed[field]!.trim()]).filter(([field, value]) => value !== before[field as ProfileField]));

  const save = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: send,
    onSuccess: (_answer, sent) => {
      toast.saved(t('adminPanel.saved'));
      onSaved(sent);
      onClose();
    },
    onError: (error) => {
      const found = serverErrors(error);
      setErrors(found);
      focusFirstError(FORM, found);
      onFailed?.(error);
    },
  });
  // No permission, or the account is inactive: sending it again changes nothing.
  const final = isApiError(save.error) && [403, 409].includes(save.error.status);
  const message = save.error && !save.isPending && !Object.keys(serverErrors(save.error)).length ? problem(save.error) : null;

  return (
    <EditDialog
      title={title}
      save={t('settings.save')}
      changed={Object.keys(changes).length > 0 && !final}
      busy={save.isPending}
      error={null}
      onSubmit={() => {
        setSubmitted(true);
        const found = checkAccount(changes);
        setErrors(found);
        if (Object.keys(found).length) return focusFirstError(FORM, found);
        toast.saving();
        save.mutate(changes);
      }}
      onClose={onClose}
    >
      {fields.map((field, i) => (
        <ProfileInput
          key={field}
          field={field}
          form={FORM}
          value={typed[field]!}
          error={errors[field]}
          hint={hints?.[field]}
          autoComplete="off"
          readOnly={save.isPending}
          autofocus={i === 0}
          onChange={(value) => {
            setTyped({ ...typed, [field]: value });
            setErrors({ ...errors, [field]: submitted ? checkAccount({ [field]: value.trim() })[field] : undefined });
          }}
        />
      ))}
      {message && <Banner tone="error">{message}</Banner>}
    </EditDialog>
  );
}
