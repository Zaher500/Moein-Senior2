import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';
import { setPreferences, usePreferences, type Language, type ThemeChoice } from '../../theme/preferences';
import { useCurrentUser } from '../auth/guards';
import type { ProfileField } from '../auth/ProfileFields';
import { DeleteSection } from './DeleteSection';
import { PasswordDialog } from './PasswordDialog';
import { ProfileDialog } from './ProfileDialog';
import { ControlRow, Row, Section } from './Section';

/**
 * Settings: one row for each thing, with how it is now. A button opens a dialog with only that thing. Appearance
 * applies at once and persists through the preferences store (index.html re-applies it before first paint, so a
 * reload does not flash). Logging out is in the menus of the shell.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const { theme, lang } = usePreferences();
  const [open, setOpen] = useState<ProfileField | 'password'>();
  const close = () => setOpen(undefined);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Section id="settings-account" title={t('settings.account')}>
        <Row id="settings-row-username" label={t('auth.signup.username')} action={t('settings.edit')} onAction={() => setOpen('username')}>
          <bdi>{user.username}</bdi>
        </Row>
        <Row id="settings-row-email" label={t('auth.signup.email')} action={t('settings.edit')} onAction={() => setOpen('email')}>
          <bdi dir="ltr">{user.email}</bdi>
        </Row>
        <Row id="settings-row-phone" label={t('auth.signup.phone')} action={t(user.phone ? 'settings.edit' : 'settings.add')} onAction={() => setOpen('phone')}>
          {user.phone ? <bdi dir="ltr">{user.phone}</bdi> : t('settings.noPhone')}
        </Row>
        <Row id="settings-row-password" label={t('auth.signup.password')} action={t('settings.change')} onAction={() => setOpen('password')}>
          <span aria-hidden="true">••••••••</span>
        </Row>
      </Section>
      <Section id="settings-appearance" title={t('appearance.title')}>
        <ControlRow label={t('appearance.theme')}>
          <SegmentedControl<ThemeChoice>
            hideLegend
            legend={t('appearance.theme')}
            value={theme}
            onChange={(next) => setPreferences({ theme: next })}
            options={[
              { value: 'light', label: t('appearance.themeLight'), icon: 'lightMode' },
              { value: 'dark', label: t('appearance.themeDark'), icon: 'darkMode' },
              { value: 'system', label: t('appearance.themeSystem'), icon: 'contrast' },
            ]}
          />
        </ControlRow>
        <ControlRow label={t('appearance.language')}>
          <SegmentedControl<Language>
            hideLegend
            legend={t('appearance.language')}
            value={lang}
            onChange={(next) => setPreferences({ lang: next })}
            options={[
              { value: 'ar', label: t('appearance.langAr') },
              { value: 'en', label: t('appearance.langEn') },
            ]}
          />
        </ControlRow>
      </Section>
      <DeleteSection />
      {open === 'password' ? <PasswordDialog onClose={close} /> : open && <ProfileDialog field={open} onClose={close} />}
    </div>
  );
}
