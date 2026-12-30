import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigation } from 'react-router';
import { noteEntry } from '../shared/lib/backCloses';
import { forgetKept } from '../shared/lib/kept';
import { takePlace } from '../shared/lib/usePlace';
import { pageOf, scrollsItself } from './pageOf';
import { usePageTitleKey } from './routeMeta';

/** Wraps every route: document title, focus on navigation, and a loading bar for lazy pages. */
export function RootLayout() {
  useDocumentTitle();
  useFocusHeadingOnNavigation();
  const { pathname, key } = useLocation();
  useEffect(() => forgetKept(), [pathname]);
  useEffect(noteEntry, [key]);
  return (
    <>
      <NavigationProgress />
      <Outlet />
    </>
  );
}

function useDocumentTitle() {
  const { t } = useTranslation();
  const titleKey = usePageTitleKey();
  useEffect(() => {
    document.title = titleKey ? `${t(titleKey)} | ${t('app.name')}` : t('app.name');
  }, [titleKey, t]);
}

/**
 * After a client-side navigation, move focus to the page's h1 so screen-reader and keyboard users
 * start at the new content (not on the link they just used). Skipped on the first load, and between
 * two conversations of the assistant (one page: it moves focus to the conversation itself).
 */
function useFocusHeadingOnNavigation() {
  const { pathname, key } = useLocation();
  const page = pageOf(pathname);
  const previous = useRef(page);
  useEffect(() => {
    if (previous.current === page) return;
    previous.current = page;
    // The first address of the visit only led on to this one (/admin): nobody has pressed anything, so no focus ring.
    if (navigator.userActivation?.hasBeenActive === false) return;
    const heading = document.querySelector<HTMLElement>('h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (!takePlace(key) && !scrollsItself(page)) window.scrollTo({ top: 0 });
  }, [page, key]);
}

/** Lazy pages load during navigation: show a thin bar and announce it once. */
function NavigationProgress() {
  const { t } = useTranslation();
  const loading = useNavigation().state === 'loading';
  return (
    <>
      <div
        aria-hidden="true"
        className={`nav-progress fixed inset-x-0 top-0 z-50 h-0.5 bg-primary ${loading ? 'nav-progress-active' : ''}`}
      />
      <p role="status" className="sr-only">
        {loading ? t('shell.loadingPage') : ''}
      </p>
    </>
  );
}
