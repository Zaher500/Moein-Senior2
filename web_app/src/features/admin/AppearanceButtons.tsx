import { useTranslation } from 'react-i18next';
import { Icon } from '../../shared/ui/Icon';
import { resolveTheme, setPreferences, usePreferences } from '../../theme/preferences';

const BUTTON = 'inline-flex h-10 min-w-10 items-center justify-center rounded-md px-2 text-label-lg text-on-surface hover:bg-surface-container-low';

/** Language and theme in the header: each button goes to the other one. "Like the device" is in My account. */
export function AppearanceButtons() {
  const { t } = useTranslation();
  const { lang, theme } = usePreferences();
  const dark = resolveTheme(theme, window.matchMedia('(prefers-color-scheme: dark)').matches) === 'dark';
  const other = lang === 'ar' ? 'en' : 'ar';
  return (
    <>
      <button type="button" lang={other} onClick={() => setPreferences({ lang: other })} className={BUTTON}>
        {t(other === 'ar' ? 'appearance.langAr' : 'appearance.langEn')}
      </button>
      <button type="button" onClick={() => setPreferences({ theme: dark ? 'light' : 'dark' })} aria-label={t(dark ? 'adminPanel.toLight' : 'adminPanel.toDark')} className={BUTTON}>
        <Icon name={dark ? 'lightMode' : 'darkMode'} />
      </button>
    </>
  );
}
