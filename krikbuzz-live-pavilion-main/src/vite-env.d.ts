/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the Antigravity backend, e.g. https://api.example.com (no trailing slash needed). */
  readonly VITE_API_BASE_URL?: string;
  /** WebSocket origin, e.g. wss://api.example.com. Derived from VITE_API_BASE_URL when omitted. */
  readonly VITE_WS_BASE_URL?: string;
  /** "live" or "mock". "mock" is rejected in production builds. */
  readonly VITE_DATA_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
