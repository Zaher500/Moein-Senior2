import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation } from 'react-router';
import emblem from '../../assets/moein-emblem.webp';
import { usePageEnter } from '../../shared/lib/usePageEnter';
import { setPreferences, usePreferences, type Language } from '../../theme/preferences';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';

/**
 * Stitch screens 1–3: the AR/EN switch (the only place outside Settings), then the emblem with the
 * app's name above the page's card. The emblem and the name stay still when moving between the pages.
 */
export function AuthLayout() {
  const { t } = useTranslation();
  const { lang } = usePreferences();
  const page = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  usePageEnter(page, pathname);
  return (
    // overflow-clip: the page sliding in never makes the page wider or taller (no scrollbar flash).
    <div className="flex min-h-dvh flex-col overflow-clip">
      <header className="flex justify-end px-6 py-5 md:px-10">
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
      <main className="flex flex-1 flex-col items-center gap-6 px-6 pb-8 md:justify-center">
        <div className="flex flex-col items-center gap-2">
          {/* Decorative: the name is the real text under it. 271 px source, shown at half size or less. */}
          <img src={emblem} alt="" width={120} height={120} className="size-24 sm:size-30" />
          <p className="font-headline text-headline-md text-primary">{t('app.name')}</p>
        </div>
        <div ref={page} className="flex w-full justify-center">
          <Outlet />
        </div>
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
