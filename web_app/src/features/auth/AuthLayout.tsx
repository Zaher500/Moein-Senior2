import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation } from 'react-router';
import { usePageEnter } from '../../shared/lib/usePageEnter';
import { setPreferences, usePreferences, type Language } from '../../theme/preferences';
import { Logo } from '../../shared/ui/Logo';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';

/** Stitch screens 1–3: top bar with the logo and the AR/EN switch (the only place outside Settings). */
export function AuthLayout() {
  const { t } = useTranslation();
  const { lang } = usePreferences();
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  usePageEnter(main, pathname);
  return (
    // overflow-clip: the page sliding in never makes the page wider or taller (no scrollbar flash).
    <div className="flex min-h-dvh flex-col overflow-clip">
      <header className="flex items-center justify-between gap-4 px-6 py-5 md:px-10">
        <Logo name={t('app.name')} />
        <SegmentedControl<Language>
          legend={t('auth.languageLegend')}
          hideLegend
          value={lang}
          onChange={(next) => setPreferences({ lang: next })}
          options={[
            { value: 'ar', label: t('appearance.langAr') },
            { value: 'en', label: t('appearance.langEn') },
          ]}
        />
      </header>
      <main ref={main} className="flex flex-1 items-start justify-center px-6 py-8 md:items-center">
        <Outlet />
      </main>
    </div>
  );
}

/** The bordered card every auth page sits in. */
export function AuthCard({ wide, children }: { wide?: boolean; children: ReactNode }) {
  return (
    <div
      className={`flex w-full flex-col gap-6 rounded-md border border-outline-variant bg-surface p-6 sm:p-8 ${wide ? 'max-w-lg' : 'max-w-md'}`}
    >
      {children}
    </div>
  );
}
