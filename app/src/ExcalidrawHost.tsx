import { memo, type ComponentProps } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";

import type { Theme } from "./desktop/scene";

/**
 * Derive the editor's types from the component props instead of importing deep
 * paths from the package. This keeps the wrapper resilient across Excalidraw
 * patch releases while still being fully type-checked.
 */
type ExcalidrawProps = ComponentProps<typeof Excalidraw>;
export type ExcalidrawAPI = Parameters<NonNullable<ExcalidrawProps["excalidrawAPI"]>>[0];
type HostOnChange = NonNullable<ExcalidrawProps["onChange"]>;
export type HostChangeArgs = Parameters<HostOnChange>;
export type SceneElements = HostChangeArgs[0];
export type SceneAppState = HostChangeArgs[1];
export type SceneFiles = HostChangeArgs[2];

type ExcalidrawUIOptions = NonNullable<ExcalidrawProps["UIOptions"]>;

/**
 * Editor UI options that keep Excalidraw's built-in JSON scene open/save paths
 * out of the desktop app. Native File → Open / Save / Save As (our Rust commands,
 * with atomic writes and `.bak` backups) are the only scene-file paths.
 *
 * - `loadScene: false` hides the built-in scene "Open" item and drops its Ctrl+O
 *   handling.
 * - `saveToActiveFile: false` hides the built-in scene "Save" item and its Ctrl+S
 *   handling, so Ctrl+S belongs to the native menu.
 * - `export.saveFileToDisk: false` removes the export dialog's JSON "Save to
 *   disk" card; Excalidraw's PNG/SVG export dialog and our native Export menu
 *   stay available.
 * - `saveFileToDisk: false` is not part of the public `CanvasActions` type, but
 *   in Excalidraw 0.18.1 the keyboard dispatcher ignores any action whose name
 *   is present in `canvasActions` with a falsy value. Adding it disables the
 *   library's `saveFileToDisk` Ctrl+Shift+S shortcut, which would otherwise
 *   still write an `.excalidraw` file from inside the webview.
 */
const UI_OPTIONS = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    saveFileToDisk: false,
    export: { saveFileToDisk: false },
  },
} as unknown as ExcalidrawUIOptions;

interface ExcalidrawHostProps {
  theme: Theme;
  onApiReady: (api: ExcalidrawAPI) => void;
  onChange: (...args: HostChangeArgs) => void;
}

/**
 * Thin wrapper around the official Excalidraw component. The editor fills the
 * window through `.excalidraw-host` in styles.css; only its built-in JSON scene
 * open/save actions are disabled (see UI_OPTIONS) so the native menus own scene
 * files. Memoised so App-level state (toasts, dirty flag, dialogs) never
 * re-renders the canvas; only a theme change or a changed callback does.
 */
function ExcalidrawHost({ theme, onApiReady, onChange }: ExcalidrawHostProps) {
  return (
    <div className="excalidraw-host">
      <Excalidraw
        theme={theme}
        excalidrawAPI={onApiReady}
        onChange={onChange}
        UIOptions={UI_OPTIONS}
      />
    </div>
  );
}

export default memo(ExcalidrawHost);
