import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { cn } from '../../shared/lib/cn';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Skeleton } from '../../shared/ui/Skeleton';
import { Spinner } from '../../shared/ui/Spinner';
import { usePreferences } from '../../theme/preferences';
import { loadGoogle, showGoogleButton, type GoogleId } from './googleScript';
import type { LoginMutation } from './useLoginMutation';

interface GoogleSignInProps {
  /** useLoginMutation(googleLogin). The page holds it, so its form can wait while Google signs in. */
  login: LoginMutation<string>;
  /** The page's own form is being sent. */
  blocked: boolean;
  /** Google gave an account: the page clears the errors of its form. */
  onStart: () => void;
}

/** "or" and Google's own button, under the form. Without a client ID there is nothing here. */
export function GoogleSignIn(props: GoogleSignInProps) {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  return clientId ? <GoogleSection clientId={clientId} {...props} /> : null;
}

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

function GoogleSection({ clientId, login, blocked, onStart }: GoogleSignInProps & { clientId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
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

  const load = useEffectEvent(() => loadGoogle(lang)); // a new language does not load it again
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
    if (blocked || login.isPending || sending.current) return;
    sending.current = true;
    onStart();
    login.mutate(credential, { onSettled: () => void (sending.current = false) });
  });

  useEffect(() => {
    if (!google || width === null) return;
    return showGoogleButton(google, clientId, box.current!, { theme: theme === 'dark' ? 'outline_dark' : 'outline', width, locale: lang }, (credential) => send(credential), () => setShown(true));
  }, [google, clientId, theme, width, lang]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 text-body-sm text-on-surface-variant">
        <span aria-hidden="true" className="h-px flex-1 bg-outline-variant" />
        {t('auth.google.or')}
        <span aria-hidden="true" className="h-px flex-1 bg-outline-variant" />
      </div>

      {/* As tall as Google's button from the start, so nothing moves when it arrives. */}
      <div ref={place} className="relative flex min-h-10 items-center justify-center" aria-busy={(!shown && !problem) || login.isPending || undefined}>
        {/* scheme-light: Google's frame is light only, and a dark page would give it a white background. */}
        <div ref={box} inert={blocked || login.isPending} className={cn('relative h-10 w-full scheme-light', problem && 'hidden', blocked && 'opacity-60', login.isPending && 'invisible')} />
        {!shown && !problem && <Skeleton className="absolute inset-0 mx-auto max-w-100" />}
        {problem && (
          <div className="flex flex-wrap items-center justify-center gap-x-2 text-center text-body-sm text-on-surface-variant">
            <span role="status">{t('auth.google.notLoaded')}</span>
            <Button
              size="sm"
              variant="ghost"
              loading={problem === 'retrying'}
              onClick={() => {
                setProblem('retrying');
                setAttempt((n) => n + 1);
              }}
            >
              {t('common.retry')}
            </Button>
          </div>
        )}
        {login.isPending && (
          <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-body-md text-on-surface-variant">
            <Spinner className="text-primary" />
            {t('auth.verify.signingIn')}
          </p>
        )}
      </div>

      {login.isError && (
        <Banner tone="error">
          {errorText(describeError(login.error, { 400: 'errors.googleFailed', 401: 'errors.googleFailed', 403: 'errors.googleFailed', 409: 'errors.googleFailed' }))}
        </Banner>
      )}
    </div>
  );
}
