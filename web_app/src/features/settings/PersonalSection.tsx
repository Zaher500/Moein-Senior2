import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Fold } from '../../shared/ui/Fold';
import { useToast } from '../../shared/ui/Toast';
import { checkAccount, focusFirstError, serverErrors, type AccountErrors } from '../auth/accountRules';
import { useCurrentUser } from '../auth/guards';
import { ProfileFields, type ProfileField } from '../auth/ProfileFields';
import { checkPassword, saveProfile, WrongPassword } from './account';
import { CurrentPassword, type PasswordProblem } from './CurrentPassword';
import { Section } from './Section';

const FORM = 'settings';
const ORDER = ['username', 'email', 'current', 'phone'];
type Values = Record<ProfileField, string>;

/** The backend says some of these about the whole form, others about the field. */
function fieldErrors(error: unknown): AccountErrors {
  const found = serverErrors(error);
  const text = describeError(error);
  if (text.key === 'errors.usernameTaken') found.username = text;
  if (text.key === 'errors.emailTaken') found.email = text;
  return found;
}

export function PersonalSection() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const title = useRef<HTMLHeadingElement>(null);

  const saved: Values = { username: user.username, email: user.email, phone: user.phone ?? '' };
  const [edits, setEdits] = useState<Partial<Values>>({});
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<AccountErrors>({});
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const values = { ...saved, ...edits };

  /** Only what is different from what is saved. */
  const changesIn = (all: Values): Partial<Values> => {
    const clean = { username: all.username.trim(), email: all.email.trim(), phone: all.phone };
    return Object.fromEntries(Object.entries(clean).filter(([field, value]) => value !== saved[field as ProfileField]));
  };
  const changes = changesIn(values);
  const newEmail = changes.email !== undefined;

  const save = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async () => {
      if (newEmail) await checkPassword(queryClient, password);
      await saveProfile(queryClient, changes);
    },
    onSuccess: () => {
      // What was typed in the meantime stays.
      setEdits((now) => Object.fromEntries(Object.entries(now).filter(([field, value]) => value !== edits[field as ProfileField])));
      setPassword('');
      setSubmitted(false);
      toast.show({ message: t('settings.personal.saved'), tone: 'success' });
      // The button is off now, and the password field is gone: the focus must not get lost.
      if (!(document.activeElement instanceof HTMLInputElement) || document.activeElement.id === `${FORM}-current`) title.current?.focus({ preventScroll: true });
    },
    onError: (error) => {
      if (error instanceof WrongPassword) {
        setProblem('wrong');
        return focusFirstError(FORM, { current: true }, ORDER);
      }
      const found = fieldErrors(error);
      setErrors(found);
      focusFirstError(FORM, found, ORDER);
    },
  });

  const update = (field: ProfileField, value: string) => {
    const next = { ...edits, [field]: value };
    setEdits(next);
    setErrors((now) => (submitted ? checkAccount(changesIn({ ...saved, ...next })) : { ...now, [field]: undefined }));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending || !Object.keys(changes).length) return;
    setSubmitted(true);
    const found = checkAccount(changes);
    const missing = newEmail && !password ? 'required' : null;
    setErrors(found);
    setProblem(missing);
    if (Object.keys(found).length || missing) return focusFirstError(FORM, { ...found, current: missing }, ORDER);
    save.mutate();
  };

  const { error } = save;
  const onForm = error && !(error instanceof WrongPassword) && !Object.keys(fieldErrors(error)).length;

  return (
    <Section id="settings-personal" title={t('settings.personal.title')} titleRef={title}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <ProfileFields
          form={FORM}
          values={values}
          errors={errors}
          onChange={update}
          underEmail={
            // Folded it takes no room, nor the space before it. Its sides leave room for the focus ring.
            <Fold open={newEmail} className="-mx-1 -mt-4">
              <div className="flex flex-col gap-4 px-1 pt-1.5 pb-1">
                <p className="text-body-sm text-on-surface-variant">{t('settings.personal.emailHint')}</p>
                <CurrentPassword
                  id={`${FORM}-current`}
                  hint={t('settings.personal.whyPassword')}
                  value={password}
                  onChange={(value) => {
                    setPassword(value);
                    setProblem(null);
                  }}
                  problem={problem}
                  disabled={!newEmail} // a password manager must not fill in what is not shown
                />
              </div>
            </Fold>
          }
        />
        {onForm && <Banner tone="error">{errorText(isApiError(error) ? describeError(error) : { key: 'errors.unknown' })}</Banner>}
        <div>
          <Button type="submit" loading={save.isPending} disabled={!Object.keys(changes).length}>
            {t('settings.personal.save')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
