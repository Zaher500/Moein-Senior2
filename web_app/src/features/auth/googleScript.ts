// Google's own sign-in library (https://developers.google.com/identity/gsi/web). Only its button is used:
// no One Tap and no automatic sign-in. Loaded by GoogleSignIn.tsx, so only on the login and sign-up pages.

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const LOAD_TIMEOUT_MS = 10_000;

interface ButtonOptions {
  type: 'standard';
  /** Both have a border and a plain logo; the filled themes put the logo in a white box. */
  theme: 'outline' | 'outline_dark';
  size: 'large';
  text: 'continue_with';
  /** 4 px corners. Ours are 10 px; Google's only other shape is a full pill. */
  shape: 'rectangular';
  logo_alignment: 'center';
  /** Pixels; Google allows 200 to 400. */
  width: number;
  locale: string;
}

export interface GoogleId {
  initialize(options: { client_id: string; callback: (response: { credential?: string }) => void; auto_select: false }): void;
  renderButton(parent: HTMLElement, options: ButtonOptions): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } };
  }
}

let loading: Promise<GoogleId> | null = null;
// Google first draws the button in the script's language, then puts its frame (in `locale`) over it. That first
// drawing needs the direction of its own language: in the other one the logo covers the text.
let scriptLang = 'en';

/** Loads the library once, in the language on screen. A failed or slow load is forgotten, so calling again is the retry. */
export function loadGoogle(lang: string): Promise<GoogleId> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      loading = null;
      reject(new Error('Google sign-in did not load'));
    };
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    scriptLang = lang;
    script.src = `${SCRIPT_URL}?hl=${lang}`;
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      const id = window.google?.accounts?.id;
      if (!id) return fail();
      clearTimeout(timer);
      resolve(id);
    };
    document.head.append(script);
  });
  return loading;
}

// Google takes one callback for the whole visit, so it is set once and passes the credential on to the button on screen.
let initialized: GoogleId | null = null;
let onCredential: ((credential: string) => void) | null = null;

const FRAME_CHECK_MS = 50;
/** The first button: soon the draft is better than nothing. A new language or theme: the old button still works. */
const FIRST_WAIT_MS = 1500;
const NEXT_WAIT_MS = 4000;

/**
 * Google draws a quick draft, then its frame, and for a moment both are there. So each button is made in a hidden
 * layer: what was in `parent` stays until the frame has loaded. No frame, or a very slow one: the draft works too.
 */
function whenDrawn(layer: HTMLElement, waitMs: number, run: () => void): () => void {
  const frame = layer.querySelector('iframe');
  if (!frame) {
    run();
    return () => {};
  }
  let loaded = false;
  let ready = false;
  frame.addEventListener('load', () => (loaded = true), { once: true });
  const until = Date.now() + waitMs;
  const timer = setInterval(() => {
    // Ready twice in a row: by the second time the draft is gone.
    if (ready || Date.now() >= until) {
      clearInterval(timer);
      run();
    } else ready = loaded && frame.offsetHeight > 0;
  }, FRAME_CHECK_MS);
  return () => clearInterval(timer);
}

/**
 * Puts the button into `parent`, in place of the one before it. Returns the cleanup; a button on screen stays until
 * the next one is ready. The credential only goes to `handler`: never log or store it.
 */
export function showGoogleButton(
  id: GoogleId,
  clientId: string,
  parent: HTMLElement,
  options: Pick<ButtonOptions, 'theme' | 'width' | 'locale'>,
  handler: (credential: string) => void,
  onShown: () => void,
): () => void {
  if (initialized !== id) {
    id.initialize({ client_id: clientId, auto_select: false, callback: ({ credential }) => credential && onCredential?.(credential) });
    initialized = id;
  }
  onCredential = handler;
  const layer = document.createElement('div');
  // Cut 3 px outside: room for the focus ring, but not for the frame while it is still under the draft.
  layer.className = 'absolute inset-0 flex items-start justify-center [clip-path:inset(-3px)]';
  layer.style.opacity = '0'; // with visibility: hidden Google's frame takes over a second longer
  layer.inert = true;
  layer.dir = scriptLang === 'ar' ? 'rtl' : 'ltr';
  const waitMs = parent.children.length > 0 ? NEXT_WAIT_MS : FIRST_WAIT_MS;
  parent.append(layer);
  id.renderButton(layer, { type: 'standard', size: 'large', text: 'continue_with', shape: 'rectangular', logo_alignment: 'center', ...options });
  let shown = false;
  const cancel = whenDrawn(layer, waitMs, () => {
    shown = true;
    // Moving a frame would load it again, so the others go and this one stays where it is.
    for (const other of [...parent.children]) if (other !== layer) other.remove();
    layer.style.opacity = '';
    layer.inert = false;
    onShown();
  });
  return () => {
    cancel();
    if (onCredential === handler) onCredential = null;
    if (!shown) layer.remove();
  };
}
