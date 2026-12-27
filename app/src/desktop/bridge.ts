/**
 * The only module that talks to Tauri. Every function maps 1:1 to a command or
 * plugin API so the React layer never needs to know about `invoke` payloads.
 *
 * Tauri command arguments are camelCase on the JS side and snake_case in Rust
 * (Tauri's default argument renaming); struct fields use serde camelCase.
 *
 * Callers must check `isDesktop()` first: in a plain browser tab only the
 * Excalidraw editor itself is available (see App.tsx).
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

import { ensureExtension } from "./scene";

/** True inside the Tauri webview; false in a plain browser (`vite dev`). */
export function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface SceneFile {
  path: string;
  content: string;
  size: number;
}

export interface WriteResult {
  path: string;
  bytes: number;
  backup: string | null;
}

export interface ExportResult {
  path: string;
  bytes: number;
}

export interface RecentEntry {
  path: string;
  name: string;
  openedAt: number;
}

export interface AutosaveRecord {
  version: number;
  documentPath: string | null;
  savedAt: number;
  scene: string;
}

export interface PickedScene {
  path: string;
  content: string;
}

// ---------------------------------------------------------------------------
// Scene commands
// ---------------------------------------------------------------------------

export function readScene(path: string): Promise<SceneFile> {
  return invoke<SceneFile>("read_scene", { path });
}

export function writeScene(path: string, content: string): Promise<WriteResult> {
  return invoke<WriteResult>("write_scene", { path, content });
}

/** Autosave to the document's own file: atomic, validated, never touches `.bak`. */
export function autosaveScene(path: string, content: string): Promise<WriteResult> {
  return invoke<WriteResult>("autosave_scene", { path, content });
}

export function writeExport(path: string, dataBase64: string): Promise<ExportResult> {
  return invoke<ExportResult>("write_export", { path, dataBase64 });
}

// ---------------------------------------------------------------------------
// Recent files
// ---------------------------------------------------------------------------

export function recentList(): Promise<RecentEntry[]> {
  return invoke<RecentEntry[]>("recent_list");
}

export function recentAdd(path: string): Promise<RecentEntry[]> {
  return invoke<RecentEntry[]>("recent_add", { path });
}

export function recentClear(): Promise<void> {
  return invoke<void>("recent_clear");
}

// ---------------------------------------------------------------------------
// Autosave
// ---------------------------------------------------------------------------

export function autosaveRead(): Promise<AutosaveRecord | null> {
  return invoke<AutosaveRecord | null>("autosave_read");
}

export function autosaveWrite(documentPath: string | null, scene: string): Promise<AutosaveRecord> {
  return invoke<AutosaveRecord>("autosave_write", { documentPath, scene });
}

export function autosaveClear(): Promise<void> {
  return invoke<void>("autosave_clear");
}

// ---------------------------------------------------------------------------
// Window / startup
// ---------------------------------------------------------------------------

export function takePendingOpen(): Promise<string | null> {
  return invoke<string | null>("take_pending_open");
}

export async function setWindowTitle(title: string): Promise<void> {
  if (!isDesktop()) {
    document.title = title;
    return;
  }
  await invoke<void>("set_window_title", { title });
}

export function closeWindow(): Promise<void> {
  return getCurrentWindow().close();
}

// ---------------------------------------------------------------------------
// Native dialogs
// ---------------------------------------------------------------------------

const SCENE_FILTER = { name: "Excalidraw scene", extensions: ["excalidraw"] };

/** Show the native open dialog and read the chosen scene. Returns null if cancelled. */
export async function pickSceneToOpen(): Promise<PickedScene | null> {
  const selected = await openDialog({
    title: "Open Excalidraw scene",
    multiple: false,
    directory: false,
    filters: [SCENE_FILTER],
  });
  // With `multiple: false` Tauri resolves to a string path (or null).
  if (typeof selected !== "string") return null;
  const file = await readScene(selected);
  return { path: selected, content: file.content };
}

/** Show the native save dialog for a scene. Returns null if cancelled. */
export async function pickSceneSavePath(defaultPath: string): Promise<string | null> {
  const selected = await saveDialog({
    title: "Save Excalidraw scene",
    defaultPath,
    filters: [SCENE_FILTER],
  });
  return selected ? ensureExtension(selected, ".excalidraw") : null;
}

/** Show the native save dialog for an export (PNG or SVG). Returns null if cancelled. */
export async function pickExportSavePath(options: {
  title: string;
  defaultPath: string;
  filterName: string;
  extension: string;
}): Promise<string | null> {
  const selected = await saveDialog({
    title: options.title,
    defaultPath: options.defaultPath,
    filters: [{ name: options.filterName, extensions: [options.extension] }],
  });
  return selected ? ensureExtension(selected, options.extension) : null;
}

// ---------------------------------------------------------------------------
// Events emitted by the Rust side / window
// ---------------------------------------------------------------------------

/** Native menu clicks arrive as `menu-action` with the menu item id (e.g. "file.save"). */
export function onMenuAction(handler: (action: string) => void): Promise<UnlistenFn> {
  return listen<string>("menu-action", (event) => handler(event.payload));
}

/** Emitted when a second app instance was launched (with or without a file). */
export function onOpenFileRequest(handler: () => void): Promise<UnlistenFn> {
  return listen<null>("open-file", () => handler());
}

/**
 * Listen for the window close request. `handler` receives a `preventDefault`
 * callback that must be called synchronously if the close should be deferred
 * (e.g. while asking about unsaved changes).
 */
export function onWindowCloseRequested(
  handler: (preventDefault: () => void) => void,
): Promise<UnlistenFn> {
  return getCurrentWindow().onCloseRequested((event) => {
    handler(() => event.preventDefault());
  });
}

/** Files dropped from the OS onto the window (native Tauri drag-and-drop, includes paths). */
export function onFileDrop(handler: (paths: string[]) => void): Promise<UnlistenFn> {
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type === "drop") handler(event.payload.paths);
  });
}

/** Open an http(s) link in the user's default browser (help menu only). */
export async function openExternalUrl(url: string): Promise<void> {
  await openUrl(url);
}
