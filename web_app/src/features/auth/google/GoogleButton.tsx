import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../../shared/lib/cn';
import { Spinner } from '../../../shared/ui/Spinner';
import { usePreferences } from '../../../theme/preferences';
import { GooglePlaceholder, GoogleRetry } from '../LazyGoogle';
import { loadGoogle, showGoogleButton, type GoogleId } from './googleScript';

// The theme on screen, also when it follows the system.
const readTheme = () => document.documentElement.getAttribute('data-theme');
function watchTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

const RESIZE_SETTLE_MS = 150;
/** Google allows 200 to 400 px. */
const buttonWidth = (node: HTMLElement) => Math.min(400, Math.max(200, Math.floor(node.clientWidth)));

interface GoogleButtonProps {
  /** What Google gave is being checked: `pendingText` stands in place of the button. */
  pending: boolean;
  pendingText: string;
  /** The button cannot be used now. */
  blocked: boolean;
  /** Never log or store it. Another one is not passed on until this is settled. */
  onCredential: (credential: string) => Promise<unknown>;
}

/** Google's own button, or that it did not load. */
export function GoogleButton({ pending, pendingText, blocked, onCredential }: GoogleButtonProps) {
  const { t } = useTranslation();
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  const { lang } = usePreferences();
  const theme = useSyncExternalStore(watchTheme, readTheme);
  const place = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const [google, setGoogle] = useState<GoogleId | null>(null);
  const [problem, setProblem] = useState<'failed' | 'retrying' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [shown, setShown] = useState(false);
  const [width, setWidth] = useState<number | null>(null);

  const load = useEffectEvent(() => (clientId ? loadGoogle(lang) : Promise.reject(new Error('No client ID')))); // a new language does not load it again
  useEffect(() => {
    let here = true;
    load().then(
      (id) => {
        if (!here) return;
        setGoogle(id);
        setProblem(null);
      },
      () => here && setProblem('failed'),
    );
    return () => {
      here = false;
    };
  }, [attempt]);

  useLayoutEffect(() => {
    const node = place.current!;
    const measure = () => setWidth(buttonWidth(node));
    measure();
    if (typeof ResizeObserver !== 'function') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, RESIZE_SETTLE_MS); // each new width draws the button again
    });
    observer.observe(node);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  const send = useEffectEvent((credential: string) => {
    if (blocked || sending.current) return;
    sending.current = true; // at once, and not only when this is drawn again
    const settled = () => void (sending.current = false);
    onCredential(credential).then(settled, settled); // the caller shows the error
  });

  useEffect(() => {
    if (!google || !clientId || width === null) return;
    return showGoogleButton(google, clientId, box.current!, { theme: theme === 'dark' ? 'outline_dark' : 'outline', width, locale: lang }, (credential) => send(credential), () => setShown(true));
  }, [google, clientId, theme, width, lang]);

  const retry = () => {
    setProblem('retrying');
    setAttempt((n) => n + 1);
  };
  return (
    // As tall as Google's button from the start, so nothing moves when it arrives.
    <div ref={place} className="relative min-h-10" aria-busy={(!shown && !problem) || pending || undefined}>
      {/* scheme-light: Google's frame is light only, and a dark page would give it a white background. */}
      <div ref={box} inert={blocked || pending} className={cn('relative h-10 w-full scheme-light', problem && 'hidden', blocked && 'opacity-60', pending && 'invisible')} />
      {!shown && !problem && (
        <div className="absolute inset-0">
          <GooglePlaceholder />
        </div>
      )}
      {problem && <GoogleRetry text={t('auth.google.notLoaded')} retrying={problem === 'retrying'} onRetry={retry} />}
      {pending && (
        <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-body-md text-on-surface-variant">
          <Spinner className="text-primary" />
          {pendingText}
        </p>
      )}
    </div>
  );
}
