import { useTranslation } from 'react-i18next';
import { setPreferences, usePreferences, type Language, type ThemeChoice } from '../../theme/preferences';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';
import { useCurrentUser } from '../auth/guards';
import { LogoutButton } from '../auth/LogoutButton';

/**
 * Settings. Card 1 has only Appearance (and Log out); profile and password come later.
 * Changes apply at once and persist through the preferences store (index.html re-applies
 * them before first paint, so a reload does not flash).
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const { theme, lang } = usePreferences();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <section aria-labelledby="settings-appearance" className="flex flex-col gap-5 rounded-md border border-outline-variant bg-surface p-6">
        <div className="flex flex-col gap-1">
          <h2 id="settings-appearance" className="font-headline text-headline-sm text-on-surface">
            {t('appearance.title')}
          </h2>
          <p className="text-body-sm text-on-surface-variant">{t('settings.appearanceHint')}</p>
        </div>
        <SegmentedControl<ThemeChoice>
          legend={t('appearance.theme')}
          value={theme}
          onChange={(next) => setPreferences({ theme: next })}
          options={[
            { value: 'light', label: t('appearance.themeLight'), icon: 'lightMode' },
            { value: 'dark', label: t('appearance.themeDark'), icon: 'darkMode' },
            { value: 'system', label: t('appearance.themeSystem'), icon: 'contrast' },
          ]}
        />
        <SegmentedControl<Language>
          legend={t('appearance.language')}
          value={lang}
          onChange={(next) => setPreferences({ lang: next })}
          options={[
            { value: 'ar', label: t('appearance.langAr') },
            { value: 'en', label: t('appearance.langEn') },
          ]}
        />
      </section>

      <section aria-labelledby="settings-account" className="flex flex-col gap-4 rounded-md border border-outline-variant bg-surface p-6">
        <div className="flex flex-col gap-1">
          <h2 id="settings-account" className="font-headline text-headline-sm text-on-surface">
            {t('settings.account')}
          </h2>
          <p className="text-body-md text-on-surface-variant">{t('admin.signedInAs', { username: user.username })}</p>
          <p className="text-body-sm text-on-surface-variant">{t('settings.logoutHint')}</p>
        </div>
        <div>
          <LogoutButton />
        </div>
      </section>
    </div>
  );
}
