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

interface ExcalidrawHostProps {
  theme: Theme;
  onApiReady: (api: ExcalidrawAPI) => void;
  onChange: (...args: HostChangeArgs) => void;
}

/**
 * Thin wrapper around the official Excalidraw component. The editor is rendered
 * unmodified and fills the window through `.excalidraw-host` in styles.css.
 * Memoised so App-level state (toasts, dirty flag, dialogs) never re-renders the
 * canvas; only a theme change or a changed callback does.
 */
function ExcalidrawHost({ theme, onApiReady, onChange }: ExcalidrawHostProps) {
  return (
    <div className="excalidraw-host">
      <Excalidraw theme={theme} excalidrawAPI={onApiReady} onChange={onChange} />
    </div>
  );
}

export default memo(ExcalidrawHost);
