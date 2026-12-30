import { useTranslation } from 'react-i18next';
import { setPreferences, usePreferences, type Language, type ThemeChoice } from '../../theme/preferences';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';
import { useCurrentUser } from '../auth/guards';
import { LogoutButton } from '../auth/LogoutButton';
import { DeleteSection } from './DeleteSection';
import { PasswordSection } from './PasswordSection';
import { PersonalSection } from './PersonalSection';
import { Section } from './Section';

/**
 * Settings. Appearance applies at once and persists through the preferences store (index.html re-applies it before
 * first paint, so a reload does not flash). The other parts have their own button.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const { theme, lang } = usePreferences();

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <PersonalSection />
      <PasswordSection />
      <Section id="settings-appearance" title={t('appearance.title')} hint={t('settings.appearanceHint')}>
        <div className="flex flex-col gap-5">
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
        </div>
      </Section>
      <Section
        id="settings-logout"
        title={t('auth.logout')}
        hint={
          <>
            <p>{t('admin.signedInAs', { username: user.username })}</p>
            <p>{t('settings.logoutHint')}</p>
          </>
        }
      >
        <LogoutButton />
      </Section>
      <DeleteSection />
    </div>
  );
}
