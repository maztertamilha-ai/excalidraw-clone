/// <reference types="vite/client" />

interface Window {
  /**
   * Base URL Excalidraw uses to load its fonts and other assets. Set in main.tsx
   * before the Excalidraw module is imported so the app never reaches a CDN.
   */
  EXCALIDRAW_ASSET_PATH?: string;
}
