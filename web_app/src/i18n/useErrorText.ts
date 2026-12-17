import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ErrorText } from '../shared/api/messages';

/** Turns an ErrorText (from describeError / describeFieldMessage) into text in the current language. */
export function useErrorText(): (error: ErrorText) => string {
  const { t } = useTranslation();
  return useCallback((error: ErrorText) => t(error.key, error.params ?? {}), [t]);
}
