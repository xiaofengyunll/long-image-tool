/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPPORTED_ARCHIVE_FORMATS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
