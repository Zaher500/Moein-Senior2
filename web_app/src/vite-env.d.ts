interface ImportMetaEnv {
  /** Base URL for API calls. Empty = same origin (dev/preview proxy to the gateway). */
  readonly VITE_API_BASE_URL?: string;
  /** Google OAuth client ID (public). Empty = no Google button on the login and sign-up pages. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
