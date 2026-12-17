interface ImportMetaEnv {
  /** Base URL for API calls. Empty = same origin (dev/preview proxy to the gateway). */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
