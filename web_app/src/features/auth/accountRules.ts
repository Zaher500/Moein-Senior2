import { isApiError } from '../../shared/api/errors';
import { describeFieldMessage, type ErrorText } from '../../shared/api/messages';
import { onlyDigits } from '../../shared/lib/digits';

// The rules of an account's data, for sign-up and Settings. They mirror the backend (Account serializers/models):
// username ≤ 150, valid email, phone ≤ 10 characters, password ≥ 6, passwords match.
const USERNAME_MAX = 150;
const PHONE_MAX = 10;
const PASSWORD_MIN = 6;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** In the order they are shown. */
export const ACCOUNT_FIELDS = ['username', 'email', 'phone', 'password', 'confirm'] as const;
export type AccountField = (typeof ACCOUNT_FIELDS)[number];
export type AccountValues = Record<AccountField, string>;
export type AccountErrors = Partial<Record<AccountField, ErrorText>>;

const REQUIRED: ErrorText = { key: 'errors.required' };
const RULES: Record<AccountField, (value: string, all: Partial<AccountValues>) => ErrorText | false> = {
  username: (value) => (!value.trim() ? REQUIRED : value.trim().length > USERNAME_MAX && { key: 'errors.tooLong', params: { max: USERNAME_MAX } }),
  email: (value) => (!value.trim() ? REQUIRED : !EMAIL_PATTERN.test(value.trim()) && { key: 'errors.emailInvalid' }),
  phone: (value) => value.length > PHONE_MAX && { key: 'errors.phoneDigits' },
  password: (value) => (!value ? REQUIRED : value.length < PASSWORD_MIN && { key: 'errors.tooShort', params: { min: PASSWORD_MIN } }),
  confirm: (value, all) => (!value ? REQUIRED : value !== all.password && { key: 'errors.passwordsDontMatch' }),
};

/** What is wrong with these fields (the ones given in `values`). */
export function checkAccount(values: Partial<AccountValues>): AccountErrors {
  const errors: AccountErrors = {};
  for (const field of ACCOUNT_FIELDS) {
    const value = values[field];
    const error = value !== undefined && RULES[field](value, values);
    if (error) errors[field] = error;
  }
  return errors;
}

/** What was typed, as the field shows it. Phone: ٠١٢ → 012, without spaces and dashes. */
export const asTyped = (field: AccountField, raw: string) => (field === 'phone' ? onlyDigits(raw) : raw);

/** The backend's errors about single fields. */
export function serverErrors(error: unknown): AccountErrors {
  const errors: AccountErrors = {};
  if (!isApiError(error)) return errors;
  for (const [name, messages] of Object.entries(error.fieldErrors)) {
    const field = ACCOUNT_FIELDS.find((known) => known === (name === 'password_confirm' ? 'confirm' : name));
    if (field && messages[0]) errors[field] = describeFieldMessage(messages[0], name);
  }
  return errors;
}

// A new password for a forgotten one, and an admin's: there the server also uses Django's rules
// (AUTH_PASSWORD_VALIDATORS in the Account settings), which say what is wrong in English sentences.
export type PasswordProblem = 'short' | 'common' | 'numeric' | 'likeName' | 'likeEmail' | 'other';
const DJANGO_MIN = 8;
const DJANGO_RULES: Array<[RegExp, PasswordProblem]> = [
  [/too short/i, 'short'],
  [/too common/i, 'common'],
  [/entirely numeric/i, 'numeric'],
  [/too similar to the email/i, 'likeEmail'],
  [/too similar/i, 'likeName'],
];

/** What Django's sentences say. */
export const passwordProblems = (messages: string[]): PasswordProblem[] => [
  ...new Set(messages.map((text) => DJANGO_RULES.find(([rule]) => rule.test(text))?.[1] ?? 'other')),
];

/** The ones of those rules that can be checked here. */
export function weakPassword(password: string): PasswordProblem[] {
  const weak: PasswordProblem[] = [];
  if ([...password].length < DJANGO_MIN) weak.push('short');
  if (/^\d+$/.test(password)) weak.push('numeric');
  return weak;
}

/** The fields have the ids `${form}-${field}`. */
export function focusFirstError(form: string, errors: Partial<Record<string, unknown>>, order: readonly string[] = ACCOUNT_FIELDS) {
  const first = order.find((field) => errors[field]);
  if (first) document.getElementById(`${form}-${first}`)?.focus();
}
