/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The expected HUB parent origin. See `.env.example`. */
  readonly VITE_HUB_ORIGIN: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
