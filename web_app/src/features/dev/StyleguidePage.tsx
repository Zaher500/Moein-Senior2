import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import i18n, { intlLocale } from '../../i18n';
import './devI18n';
import type { Language, ThemeChoice } from '../../theme/preferences';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Checkbox } from '../../shared/ui/Checkbox';
import { Icon } from '../../shared/ui/Icon';
import { iconPaths, type IconName } from '../../shared/ui/iconPaths';
import { Logo } from '../../shared/ui/Logo';
import { PasswordField } from '../../shared/ui/PasswordField';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';
import { Skeleton } from '../../shared/ui/Skeleton';
import { Spinner } from '../../shared/ui/Spinner';
import { TextField } from '../../shared/ui/TextField';
import { useToast } from '../../shared/ui/Toast';
import { MotionPreview } from './MotionPreview';

// Dev-only page (route exists only when import.meta.env.DEV). Each panel sets its own
// data-theme, dir and lang, so all four combinations are visible at once.

const COLOR_TOKENS = [
  'background', 'surface', 'surface-container-low', 'surface-container', 'surface-container-high',
  'on-surface', 'on-surface-variant', 'outline', 'outline-variant', 'primary', 'primary-container',
  'accent', 'accent-container', 'success', 'success-container', 'warning', 'warning-container',
  'error', 'error-container', 'focus',
] as const;

const PANELS: Array<{ theme: 'light' | 'dark'; lang: Language }> = [
  { theme: 'light', lang: 'ar' },
  { theme: 'dark', lang: 'ar' },
  { theme: 'light', lang: 'en' },
  { theme: 'dark', lang: 'en' },
];

export default function StyleguidePage() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex max-w-[1600px] flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-primary">{t('styleguide.title')}</h1>
        <p className="text-body-md text-on-surface-variant">{t('styleguide.intro')}</p>
      </header>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {PANELS.map((panel) => (
          <Panel key={`${panel.theme}-${panel.lang}`} {...panel} />
        ))}
      </div>
    </main>
  );
}

function Panel({ theme, lang }: { theme: 'light' | 'dark'; lang: Language }) {
  const t = i18n.getFixedT(lang);
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const label = `${theme === 'light' ? t('styleguide.panelLight') : t('styleguide.panelDark')} · ${dir.toUpperCase()}`;
  return (
    <section
      data-theme={theme}
      dir={dir}
      lang={lang}
      aria-label={label}
      className="flex flex-col gap-6 rounded-lg border border-outline-variant bg-background p-6 text-on-surface"
    >
      <div className="flex items-center justify-between gap-4">
        <Logo name={t('app.name')} />
        <span className="rounded-full border border-outline-variant bg-surface px-3 py-1 text-label-md">{label}</span>
      </div>
      <p className="text-body-sm text-on-surface-variant">{t('styleguide.focusNote')}</p>
      <Showcase t={t} lang={lang} />
    </section>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-md border border-outline-variant bg-surface p-5">
      <h2 className="font-headline text-title-md text-on-surface">{title}</h2>
      {children}
    </div>
  );
}

function Showcase({ t, lang }: { t: TFunction; lang: Language }) {
  const toast = useToast();
  const [theme, setTheme] = useState<ThemeChoice>('system');
  const [language, setLanguage] = useState<Language>(lang);
  const percent = new Intl.NumberFormat(intlLocale(lang), { style: 'percent', maximumFractionDigits: 1 }).format(0.885);
  const count = new Intl.NumberFormat(intlLocale(lang)).format(14);

  return (
    <>
      <Block title={t('styleguide.colors')}>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {COLOR_TOKENS.map((token) => (
            <div key={token} className="flex flex-col gap-1">
              <div
                className="h-10 rounded-sm border border-outline-variant"
                style={{ backgroundColor: `var(--color-${token})` }}
              />
              <span className="text-label-sm text-on-surface-variant" dir="ltr">
                {token}
              </span>
            </div>
          ))}
        </div>
      </Block>

      <Block title={t('styleguide.typography')}>
        <p className="font-headline text-display-lg text-primary">{t('styleguide.sampleHeading')}</p>
        <p className="font-headline text-headline-md">{t('styleguide.sampleHeading')}</p>
        <p className="font-headline text-title-md">{t('styleguide.sampleHeading')}</p>
        <p className="text-body-lg">{t('styleguide.sampleBody')}</p>
        <p className="text-body-md text-on-surface-variant tabular-nums">
          {t('styleguide.sampleNumbers', { percent, count })}
        </p>
        <p className="text-label-md">{t('appearance.title')}</p>
      </Block>

      <Block title={t('styleguide.buttons')}>
        <div className="flex flex-wrap items-center gap-3">
          <Button>{t('styleguide.primary')}</Button>
          <Button variant="secondary">{t('styleguide.secondary')}</Button>
          <Button variant="ghost">{t('styleguide.ghost')}</Button>
          <Button variant="danger">{t('styleguide.danger')}</Button>
          <Button disabled>{t('styleguide.disabled')}</Button>
          <Button loading>{t('styleguide.loadingButton')}</Button>
          <Button variant="secondary" icon="refresh">
            {t('styleguide.withIcon')}
          </Button>
          <Button size="sm">{t('styleguide.primary')}</Button>
        </div>
      </Block>

      <Block title={t('styleguide.inputs')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label={t('styleguide.courseName')}
            placeholder={t('styleguide.courseNamePlaceholder')}
            hint={t('styleguide.courseNameHint')}
          />
          <TextField
            label={t('styleguide.email')}
            type="email"
            dir="ltr"
            defaultValue="sara@example"
            error={t('styleguide.emailError')}
          />
          <TextField
            label={t('styleguide.phone')}
            optionalText={t('common.optional')}
            inputMode="numeric"
            dir="ltr"
          />
          <PasswordField
            label={t('styleguide.password')}
            defaultValue="moein-demo"
            showLabel={t('ui.showPassword')}
            hideLabel={t('ui.hidePassword')}
          />
          <TextField label={t('styleguide.disabled')} disabled defaultValue="—" />
        </div>
      </Block>

      <Block title={t('styleguide.selection')}>
        <div className="flex flex-col gap-4">
          <SegmentedControl
            legend={t('appearance.theme')}
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'system', label: t('appearance.themeSystem'), icon: 'contrast' },
              { value: 'light', label: t('appearance.themeLight'), icon: 'lightMode' },
              { value: 'dark', label: t('appearance.themeDark'), icon: 'darkMode' },
            ]}
          />
          <SegmentedControl
            legend={t('appearance.language')}
            value={language}
            onChange={setLanguage}
            options={[
              { value: 'ar', label: t('appearance.langAr') },
              { value: 'en', label: t('appearance.langEn') },
            ]}
          />
          <div className="flex flex-wrap gap-5">
            <Checkbox label={t('styleguide.checkbox')} />
            <Checkbox label={t('styleguide.checkboxChecked')} defaultChecked />
            <Checkbox label={t('styleguide.checkboxDisabled')} disabled />
          </div>
        </div>
      </Block>

      <Block title={t('styleguide.feedback')}>
        <Banner tone="error">{t('styleguide.bannerError')}</Banner>
        <Banner tone="success">{t('styleguide.bannerSuccess')}</Banner>
        <Banner tone="info">{t('styleguide.bannerInfo')}</Banner>
        <Banner tone="warning">{t('styleguide.bannerWarning')}</Banner>
      </Block>

      <Block title={t('styleguide.toasts')}>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            onClick={() => toast.show({ message: t('styleguide.toastSuccessMessage'), tone: 'success' })}
          >
            {t('styleguide.toastSuccess')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.show({ message: t('styleguide.toastErrorMessage'), tone: 'error' })}
          >
            {t('styleguide.toastError')}
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast.show({
                message: t('styleguide.toastActionMessage'),
                action: { label: t('styleguide.toastActionLabel'), onClick: () => {} },
              })
            }
          >
            {t('styleguide.toastAction')}
          </Button>
        </div>
      </Block>

      <Block title={t('styleguide.motion')}>
        <MotionPreview t={t} />
      </Block>

      <Block title={t('styleguide.loadingStates')}>
        <div className="flex items-center gap-3 text-primary">
          <Spinner label={t('common.loading')} />
          <span className="text-body-md text-on-surface-variant">{t('common.loading')}</span>
        </div>
        <div aria-busy="true" className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-5/6" />
        </div>
      </Block>

      <Block title={t('styleguide.icons')}>
        <div className="grid grid-cols-4 gap-3 sm:grid-cols-6">
          {(Object.keys(iconPaths) as IconName[]).map((name) => (
            <div key={name} className="flex flex-col items-center gap-1 text-on-surface">
              <Icon name={name} size={24} />
              <span className="text-label-sm text-on-surface-variant" dir="ltr">
                {name}
              </span>
            </div>
          ))}
        </div>
      </Block>
    </>
  );
}
