/// <reference types="vite/client" />

/**
 * Typed environment variables.
 *
 * `VITE_ENABLE_DEVTOOLS` must be accessed with DOT notation
 * (`import.meta.env.VITE_ENABLE_DEVTOOLS`), because Vite only statically
 * replaces dot access. Bracket access stays dynamic at runtime, which defeats
 * the dead-code elimination that keeps the developer tools out of a production
 * build.
 */
interface ImportMetaEnv {
  readonly VITE_ENABLE_DEVTOOLS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
