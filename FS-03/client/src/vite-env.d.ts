interface ImportMetaEnv {
  /** Origin of the API, e.g. https://api.example.com. Empty means same origin (dev proxy / Vercel rewrite). */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
