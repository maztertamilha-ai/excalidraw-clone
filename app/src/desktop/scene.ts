/**
 * Pure helpers shared by the desktop bridge and the UI.
 *
 * Nothing in this module imports Tauri, React or Excalidraw, so it can be unit
 * tested in Node with Vitest and reused from any renderer context.
 */

export const APP_NAME = "Excalidraw";
export const UNTITLED_NAME = "Untitled";
export const SCENE_EXTENSION = ".excalidraw";

export type Theme = "light" | "dark";

export interface ParsedScene {
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

/**
 * The subset of Excalidraw's appState that is safe and useful to restore from a
 * saved file. Everything else (selection, collaboration, open dialogs, ...) is
 * UI state and must not leak from an untrusted file into the live editor.
 * `theme` is intentionally absent: the app follows the system theme instead.
 */
const RESTORABLE_APP_STATE_KEYS = [
  "viewBackgroundColor",
  "gridSize",
  "gridStep",
  "gridModeEnabled",
  "zenModeEnabled",
  "scrollX",
  "scrollY",
  "currentItemStrokeColor",
  "currentItemBackgroundColor",
  "currentItemFillStyle",
  "currentItemStrokeWidth",
  "currentItemStrokeStyle",
  "currentItemRoughness",
  "currentItemOpacity",
  "currentItemFontFamily",
  "currentItemFontSize",
  "currentItemTextAlign",
  "currentItemStartArrowhead",
  "currentItemEndArrowhead",
] as const;

const NUMERIC_APP_STATE_KEYS = new Set<string>(["scrollX", "scrollY"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Minimal structural check for a scene element: Excalidraw needs every element
 * to be an object with a non-empty string `id` and `type` (an empty `{}` or an
 * array entry cannot be restored). The set of `type` values is deliberately not
 * restricted, so scenes using element kinds added in future Excalidraw versions
 * still load.
 */
function isValidSceneElement(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.type === "string" &&
    value.type.length > 0
  );
}

/**
 * Parse and lightly validate the text of an `.excalidraw` file. Throws an Error
 * with a user-presentable message when the file is not a scene.
 */
export function parseSceneText(text: string): ParsedScene {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  if (!isRecord(data)) {
    throw new Error('The file is not an Excalidraw scene (expected a JSON object).');
  }
  if (data.type !== "excalidraw") {
    throw new Error('The file is not an Excalidraw scene (missing "type": "excalidraw").');
  }
  if (!Array.isArray(data.elements)) {
    throw new Error('The file is not an Excalidraw scene (missing the "elements" list).');
  }
  if (!data.elements.every(isValidSceneElement)) {
    throw new Error(
      'The file is not an Excalidraw scene (an element is missing a non-empty "id" or "type").',
    );
  }

  const files: Record<string, unknown> = {};
  if (isRecord(data.files)) {
    for (const [key, value] of Object.entries(data.files)) {
      if (isRecord(value)) files[key] = value;
    }
  }

  const appState = isRecord(data.appState) ? sanitizeSceneAppState(data.appState) : {};

  return { elements: data.elements, appState, files };
}

/** Keep only known-safe appState fields, validating the viewport values. */
export function sanitizeSceneAppState(raw: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const key of RESTORABLE_APP_STATE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key) || raw[key] === undefined) continue;
    if (NUMERIC_APP_STATE_KEYS.has(key) && !Number.isFinite(raw[key])) continue;
    if (typeof raw[key] === "number" && !Number.isFinite(raw[key])) continue;
    clean[key] = raw[key];
  }

  const zoom = raw.zoom;
  if (isRecord(zoom) && typeof zoom.value === "number" && Number.isFinite(zoom.value)) {
    clean.zoom = { value: zoom.value };
  }
  return clean;
}

/** `filename.excalidraw — Excalidraw`, prefixed with `● ` while there are unsaved changes. */
export function formatWindowTitle(fileName: string, dirty: boolean, appName: string = APP_NAME): string {
  const safeName = fileName.trim() || UNTITLED_NAME;
  return `${dirty ? "● " : ""}${safeName} — ${appName}`;
}

/** Local 24-hour clock time for the subtle autosave toast, e.g. `09:05`. */
export function formatClockTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

/** Extract the final path segment from either Windows or POSIX paths. */
export function fileNameFromPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/);
  const name = parts[parts.length - 1] ?? "";
  return name || UNTITLED_NAME;
}

/** `Untitled.excalidraw` -> `Untitled`; leaves names without the extension untouched. */
export function exportBaseName(fileName: string): string {
  const name = fileName.trim() || UNTITLED_NAME;
  if (name.toLowerCase().endsWith(SCENE_EXTENSION)) {
    const base = name.slice(0, -SCENE_EXTENSION.length);
    return base || UNTITLED_NAME;
  }
  return name;
}

/** Append `extension` unless the path already ends with it (case-insensitive). */
export function ensureExtension(path: string, extension: string): string {
  const ext = extension.startsWith(".") ? extension : `.${extension}`;
  return path.toLowerCase().endsWith(ext.toLowerCase()) ? path : `${path}${ext}`;
}

/** `siblingPath("C:\\docs\\flow.excalidraw", "flow.png")` -> `C:\docs\flow.png`. */
export function siblingPath(sourcePath: string | null, newFileName: string): string {
  if (!sourcePath) return newFileName;
  const index = Math.max(sourcePath.lastIndexOf("/"), sourcePath.lastIndexOf("\\"));
  return index >= 0 ? `${sourcePath.slice(0, index + 1)}${newFileName}` : newFileName;
}

/** True when the path looks like an `.excalidraw` scene (used for drag-and-drop filtering). */
export function isExcalidrawPath(path: string): boolean {
  return path.toLowerCase().endsWith(SCENE_EXTENSION);
}

/** Base64-encode bytes in chunks so large images do not overflow the argument stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x4000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK_SIZE));
  }
  return btoa(binary);
}

/** Canvas background used for new/blank scenes so the theme switch applies immediately. */
export function defaultViewBackgroundColor(theme: Theme): string {
  return theme === "dark" ? "#121212" : "#ffffff";
}
