import { useCallback, useEffect, useRef, useState } from "react";
import {
  CaptureUpdateAction,
  exportToBlob,
  exportToSvg,
  serializeAsJSON,
} from "@excalidraw/excalidraw";

import ExcalidrawHost, {
  type ExcalidrawAPI,
  type SceneAppState,
  type SceneElements,
  type SceneFiles,
} from "./ExcalidrawHost";
import * as bridge from "./desktop/bridge";
import {
  UNTITLED_NAME,
  bytesToBase64,
  defaultViewBackgroundColor,
  ensureExtension,
  exportBaseName,
  fileNameFromPath,
  formatClockTime,
  formatWindowTitle,
  isExcalidrawPath,
  parseSceneText,
  siblingPath,
  type ParsedScene,
  type Theme,
} from "./desktop/scene";
import {
  AboutDialog,
  RecentDialog,
  RecoveryDialog,
  Toast,
  UnsavedDialog,
  type ToastKind,
  type ToastMessage,
  type UnsavedChoice,
} from "./overlays";

const APP_VERSION = "0.1.2";
const EXCALIDRAW_GITHUB_URL = "https://github.com/excalidraw/excalidraw";
/** How long after the last Excalidraw change before the scene is fingerprinted. */
const DIRTY_CHECK_DELAY_MS = 250;
/** How long a dirty scene must stay unchanged before it is autosaved. */
const AUTOSAVE_DELAY_MS = 1500;
/**
 * Mirrors Excalidraw's own zoom constants (ZOOM_STEP 0.1, MIN_ZOOM 0.1,
 * MAX_ZOOM 30) so View → Zoom In/Out move by the same amounts as the editor's
 * zoom buttons and stay inside its supported range.
 */
const VIEW_ZOOM_STEP = 0.1;
const VIEW_ZOOM_MIN = 0.1;
const VIEW_ZOOM_MAX = 30;

type UpdateSceneArgs = Parameters<ExcalidrawAPI["updateScene"]>[0];

// ---------------------------------------------------------------------------
// Module-level helpers
// ---------------------------------------------------------------------------

function getSystemTheme(): Theme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Follow the OS light/dark preference (WebView2 / WebKitGTK update `prefers-color-scheme`). */
function useSystemTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(getSystemTheme);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setTheme(query.matches ? "dark" : "light");
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return theme;
}

/** Full, canonical `.excalidraw` document text — what gets written to disk. */
function snapshotScene(api: ExcalidrawAPI): string | null {
  try {
    return serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), "local");
  } catch (error) {
    console.warn("Could not serialize the current scene", error);
    return null;
  }
}

/**
 * Fingerprint of the actual document content: elements, embedded files and the
 * canvas background. UI-only appState (selection, scroll, zoom, active colours)
 * is excluded, so merely panning or picking a colour never marks a document as
 * having unsaved changes.
 */
function contentFingerprint(api: ExcalidrawAPI): string | null {
  try {
    return JSON.stringify({
      viewBackgroundColor: api.getAppState().viewBackgroundColor,
      elements: api.getSceneElements(),
      files: api.getFiles(),
    });
  } catch (error) {
    console.warn("Could not fingerprint the current scene", error);
    return null;
  }
}

function describeError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export default function App() {
  const theme = useSystemTheme();
  const themeRef = useRef<Theme>(theme);
  themeRef.current = theme;

  const apiRef = useRef<ExcalidrawAPI | null>(null);
  const [apiReady, setApiReady] = useState(false);

  const [documentName, setDocumentName] = useState(UNTITLED_NAME);
  const documentNameRef = useRef(UNTITLED_NAME);
  const documentPathRef = useRef<string | null>(null);
  /**
   * Display-only name reported by Excalidraw's browser file handle, used when no
   * native document path exists. Never used as a save target.
   */
  const fileHandleNameRef = useRef<string | null>(null);

  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastSeqRef = useRef(0);

  const [unsavedOpen, setUnsavedOpen] = useState(false);
  const unsavedResolverRef = useRef<((choice: UnsavedChoice) => void) | null>(null);

  const [recentOpen, setRecentOpen] = useState(false);
  const [recentEntries, setRecentEntries] = useState<bridge.RecentEntry[]>([]);

  const [aboutOpen, setAboutOpen] = useState(false);

  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const pendingRecoveryRef = useRef<{ record: bridge.AutosaveRecord; scene: ParsedScene } | null>(
    null,
  );

  // Lifecycle / persistence bookkeeping. Everything here is a ref so the stable
  // Excalidraw callbacks never read stale React state.
  const bootstrappedRef = useRef(false);
  const sceneEpochRef = useRef(0);
  /** Fingerprint of the last loaded/saved state; null before baseline capture or for recovered work. */
  const baselineFingerprintRef = useRef<string | null>(null);
  const lastAutosavedFingerprintRef = useRef<string | null>(null);
  const dirtyTimerRef = useRef<number | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  /** Single-flight autosave pass; resolves true when the document is clean. */
  const autosavePromiseRef = useRef<Promise<boolean> | null>(null);
  /** Assigned after `scheduleAutosaveTimer` is created; used from inside a pass. */
  const scheduleAutosaveRef = useRef<() => void>(() => {});
  const autosaveEnabledRef = useRef(false);
  const savingRef = useRef(false);
  const exportingRef = useRef(false);
  const actionRef = useRef(false);
  const forceCloseRef = useRef(false);
  const closeFlowRef = useRef(false);
  /** Mirrors recoveryOpen so synchronous listeners/drains see the current gate. */
  const recoveryOpenRef = useRef(false);
  /** Latest overlay state for queued-open gating (assigned during render). */
  const recentOpenRef = useRef(false);
  const aboutOpenRef = useRef(false);
  /** True once bootstrap applied a scene, or the recovery prompt was resolved. */
  const startupReadyRef = useRef(false);
  /**
   * Single-slot queue for external open requests (second instance, drag-drop,
   * queued startup files). The newest request wins (last-in wins).
   */
  const queuedOpenRef = useRef<string | null>(null);
  /** Avoids repeating the autosave-failure toast until an autosave succeeds. */
  const autosaveFailureNotifiedRef = useRef(false);

  const actionsRef = useRef<{
    menu: (action: string) => void;
    openFile: () => void;
    drop: (paths: string[]) => void;
    closeRequest: (preventDefault: () => void) => void;
  }>({
    menu: () => {},
    openFile: () => {},
    drop: () => {},
    closeRequest: () => {},
  });

  const clearDirtyTimer = () => {
    if (dirtyTimerRef.current !== null) {
      window.clearTimeout(dirtyTimerRef.current);
      dirtyTimerRef.current = null;
    }
  };

  const cancelAutosaveTimer = () => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
  };

  const syncDirty = useCallback((next: boolean) => {
    if (dirtyRef.current === next) return;
    dirtyRef.current = next;
    setDirty(next);
  }, []);

  const showToast = useCallback((message: string, kind: ToastKind = "info") => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, message, kind });
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToast((current) => (current && current.id === id ? null : current));
  }, []);

  /**
   * Synchronous unsaved-changes check for guards (close/new/open/beforeunload).
   * `dirtyRef` is only updated by the debounced change handler, so it can lag up
   * to 250 ms behind the editor. When it is still false this compares the live
   * content fingerprint with the loaded/saved baseline; if an edit is found the
   * dirty flag is raised immediately so the title and autosave catch up.
   */
  const hasUnsavedChanges = useCallback((): boolean => {
    if (dirtyRef.current) return true;
    const api = apiRef.current;
    const baseline = baselineFingerprintRef.current;
    if (!api || baseline === null) return false;
    const fingerprint = contentFingerprint(api);
    if (fingerprint === null || fingerprint === baseline) return false;
    syncDirty(true);
    return true;
  }, [syncDirty]);

  /**
   * True while a dialog/action or a save/export means autosave must wait.
   * `allowClose` lets the close flow flush a pending file autosave even though
   * `closeFlowRef` is already set.
   */
  const isAutosaveBlocked = useCallback((allowClose: boolean): boolean => {
    if (!bridge.isDesktop() || !autosaveEnabledRef.current || !startupReadyRef.current) {
      return true;
    }
    if (actionRef.current || savingRef.current || exportingRef.current) return true;
    if (!allowClose && closeFlowRef.current) return true;
    if (unsavedResolverRef.current !== null) return true;
    if (recoveryOpenRef.current || recentOpenRef.current || aboutOpenRef.current) return true;
    return false;
  }, []);

  /**
   * Persist the current dirty scene automatically and return true when the
   * document is clean at the end of the pass.
   *
   * - Documents with a native path are written atomically to that same file
   *   without a `.bak`; on success the baseline is updated, the dirty marker is
   *   cleared, the app-data recovery copy is removed, and `Autosaved HH:MM` is
   *   shown. Edits made during the write keep the document dirty and schedule
   *   another pass.
   * - Untitled documents keep the existing app-data recovery autosave loop.
   *
   * Reads the live API each pass so an in-flight write can never make a newer
   * edit look saved.
   */
  const flushAutosave = useCallback(
    async (options?: { fromClose?: boolean }): Promise<boolean> => {
      const allowClose = options?.fromClose === true;

      while (true) {
        if (isAutosaveBlocked(allowClose)) return false;

        const running = autosavePromiseRef.current;
        if (running) {
          // A timer-triggered pass skips rather than stacking writes. The close
          // flow waits for the pass in flight, then re-checks and flushes again.
          if (!allowClose) return false;
          try {
            await running;
          } catch {
            return false;
          }
          continue;
        }

        const task = (async (): Promise<boolean> => {
          const api = apiRef.current;
          if (!api) return false;
          const epoch = sceneEpochRef.current;
          const path = documentPathRef.current;

          try {
            if (path !== null) {
              const fingerprint = contentFingerprint(api);
              if (fingerprint === null) return false;
              if (fingerprint === baselineFingerprintRef.current) {
                syncDirty(false);
                return true;
              }
              const snapshot = snapshotScene(api);
              if (snapshot === null) {
                throw new Error("the scene could not be serialized");
              }

              await bridge.autosaveScene(path, snapshot);

              // The document was replaced or moved while the write was in
              // flight: never let this pass touch the new document's state.
              if (epoch !== sceneEpochRef.current || documentPathRef.current !== path) {
                return false;
              }

              try {
                await bridge.autosaveClear();
              } catch (error) {
                console.warn("Could not clear autosave after file autosave", error);
              }

              // Clearing the recovery copy also yields; re-check before applying
              // success side effects in case the document changed meanwhile.
              if (epoch !== sceneEpochRef.current || documentPathRef.current !== path) {
                return false;
              }

              autosaveFailureNotifiedRef.current = false;
              baselineFingerprintRef.current = fingerprint;
              lastAutosavedFingerprintRef.current = null;
              cancelAutosaveTimer();

              const latest = apiRef.current;
              const latestFingerprint = latest ? contentFingerprint(latest) : null;
              const changed = latestFingerprint === null || latestFingerprint !== fingerprint;
              if (changed) {
                syncDirty(true);
                if (latest) scheduleAutosaveRef.current();
              } else {
                syncDirty(false);
              }
              showToast(`Autosaved ${formatClockTime(new Date())}`);
              return !changed;
            }

            // Untitled document: app-data recovery autosave (existing behavior).
            while (dirtyRef.current) {
              const current = apiRef.current;
              if (!current) break;
              if (epoch !== sceneEpochRef.current || documentPathRef.current !== null) break;
              const fingerprint = contentFingerprint(current);
              if (fingerprint === null || fingerprint === lastAutosavedFingerprintRef.current) {
                break;
              }
              const snapshot = snapshotScene(current);
              if (snapshot === null) break;
              await bridge.autosaveWrite(null, snapshot);
              autosaveFailureNotifiedRef.current = false;
              if (epoch !== sceneEpochRef.current || documentPathRef.current !== null) break;
              lastAutosavedFingerprintRef.current = fingerprint;
              const latest = apiRef.current;
              if (!latest || contentFingerprint(latest) === fingerprint) break;
            }
            if (
              epoch === sceneEpochRef.current &&
              documentPathRef.current === null &&
              !dirtyRef.current
            ) {
              lastAutosavedFingerprintRef.current = null;
              await bridge
                .autosaveClear()
                .catch((error) => console.warn("Could not clear autosave", error));
            }
            return !dirtyRef.current;
          } catch (error) {
            console.warn("Autosave failed", error);
            if (!autosaveFailureNotifiedRef.current) {
              autosaveFailureNotifiedRef.current = true;
              showToast(
                `Autosave failed: ${describeError(error)} Use File → Save to save your work.`,
                "error",
              );
            }
            return false;
          }
        })();

        autosavePromiseRef.current = task;
        try {
          return await task;
        } finally {
          if (autosavePromiseRef.current === task) autosavePromiseRef.current = null;
        }
      }
    },
    [isAutosaveBlocked, showToast, syncDirty],
  );

  const scheduleAutosaveTimer = useCallback((): void => {
    if (!bridge.isDesktop() || !autosaveEnabledRef.current) return;
    if (autosaveTimerRef.current !== null) window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      // Postpone while a dialog/action is active; re-check after another delay.
      if (isAutosaveBlocked(false)) {
        scheduleAutosaveTimer();
        return;
      }
      void flushAutosave();
    }, AUTOSAVE_DELAY_MS);
  }, [flushAutosave, isAutosaveBlocked]);

  scheduleAutosaveRef.current = scheduleAutosaveTimer;

  /**
   * Stable Excalidraw onChange handler. The args are ignored on purpose: the
   * debounced check reads the current state from `apiRef` once typing/dragging
   * pauses, which avoids serializing the scene on every mouse move.
   */
  const handleChange = useCallback(() => {
    // Defensive title sync: if Excalidraw's own browser file handle reports a
    // name for this document, mirror it in the title so it can never stay
    // "Untitled" while Excalidraw knows a saved file name. A native document
    // path always wins and is never overwritten by the handle; the handle name
    // is display-only (saving still goes through the native commands).
    if (documentPathRef.current === null) {
      const handleName = apiRef.current?.getAppState().fileHandle?.name;
      const nextHandleName =
        typeof handleName === "string" && handleName.trim().length > 0 ? handleName : null;
      if (nextHandleName !== fileHandleNameRef.current) {
        fileHandleNameRef.current = nextHandleName;
        const nextName = nextHandleName ?? UNTITLED_NAME;
        if (nextName !== documentNameRef.current) {
          documentNameRef.current = nextName;
          setDocumentName(nextName);
        }
      }
    }

    if (dirtyTimerRef.current !== null) window.clearTimeout(dirtyTimerRef.current);
    dirtyTimerRef.current = window.setTimeout(() => {
      dirtyTimerRef.current = null;
      const api = apiRef.current;
      if (!api) return;
      const fingerprint = contentFingerprint(api);
      if (fingerprint === null) return;

      const baseline = baselineFingerprintRef.current;
      // baseline === null means either "baseline not captured yet" (stay clean)
      // or "recovered work" (dirtyRef was set to true and must stay dirty).
      const nowDirty = baseline === null ? dirtyRef.current : fingerprint !== baseline;
      syncDirty(nowDirty);

      if (!nowDirty) {
        if (autosaveTimerRef.current !== null) {
          window.clearTimeout(autosaveTimerRef.current);
          autosaveTimerRef.current = null;
        }
        if (lastAutosavedFingerprintRef.current !== null) {
          lastAutosavedFingerprintRef.current = null;
          if (bridge.isDesktop() && autosaveEnabledRef.current) {
            void bridge
              .autosaveClear()
              .catch((error) => console.warn("Could not clear autosave", error));
          }
        }
        return;
      }

      if (fingerprint === lastAutosavedFingerprintRef.current) return;
      scheduleAutosaveTimer();
    }, DIRTY_CHECK_DELAY_MS);
  }, [scheduleAutosaveTimer, syncDirty]);

  const handleApiReady = useCallback((api: ExcalidrawAPI) => {
    apiRef.current = api;
    setApiReady(true);
  }, []);

  const setDocument = useCallback((path: string | null) => {
    documentPathRef.current = path;
    // A native path (or an explicit New/Open transition) supersedes any
    // file-handle-derived display name.
    fileHandleNameRef.current = null;
    const name = path ? fileNameFromPath(path) : UNTITLED_NAME;
    documentNameRef.current = name;
    setDocumentName(name);
  }, []);

  const emptyScene = (): ParsedScene => ({
    elements: [],
    appState: {
      viewBackgroundColor: defaultViewBackgroundColor(themeRef.current),
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 },
    },
    files: {},
  });

  /**
   * Replace the editor scene. Clean loads get a baseline fingerprint on the next
   * tick (after Excalidraw has applied the update); recovered work is marked
   * dirty immediately and never compared against a baseline until it is saved.
   * The undo/redo history is reset and the scene is applied with
   * `captureUpdate: NEVER`, so the loaded document becomes the undo baseline
   * instead of being something the next Ctrl+Z can wipe out.
   */
  const applyScene = (scene: ParsedScene, options: { path: string | null; payloadDirty: boolean }) => {
    const api = apiRef.current;
    if (!api) return;
    sceneEpochRef.current += 1;
    const epoch = sceneEpochRef.current;
    clearDirtyTimer();
    cancelAutosaveTimer();
    baselineFingerprintRef.current = null;
    lastAutosavedFingerprintRef.current = null;
    autosaveFailureNotifiedRef.current = false;

    const update = {
      elements: scene.elements as unknown as SceneElements,
      files: scene.files as unknown as SceneFiles,
      appState: {
        ...scene.appState,
        theme: themeRef.current,
        // Never carry an Excalidraw browser file handle across a scene change;
        // the native document path is the single source of truth.
        fileHandle: null,
      } as unknown as SceneAppState,
      // Loaded scenes are the undo baseline: update the history snapshot but
      // never record an undo step for them.
      captureUpdate: CaptureUpdateAction.NEVER,
    } as UpdateSceneArgs;
    // Forget the previous document's undo/redo stack, then apply the scene
    // (Excalidraw's own initializeScene order: reset history, updateSnapshot).
    // Undoing the first edit after a load can then only revert that edit.
    api.history.clear();
    api.updateScene(update);

    setDocument(options.path);
    syncDirty(options.payloadDirty);

    if (options.payloadDirty) return;
    window.setTimeout(() => {
      if (epoch !== sceneEpochRef.current) return;
      const current = apiRef.current;
      if (!current) return;
      baselineFingerprintRef.current = contentFingerprint(current);
    }, 0);
  };

  const clearAutosaveFile = async () => {
    cancelAutosaveTimer();
    lastAutosavedFingerprintRef.current = null;
    autosaveFailureNotifiedRef.current = false;
    if (!bridge.isDesktop()) return;
    try {
      await bridge.autosaveClear();
    } catch (error) {
      console.warn("Could not clear autosave", error);
    }
  };

  // -------------------------------------------------------------------------
  // Unsaved-changes prompt
  // -------------------------------------------------------------------------

  const askUnsaved = (): Promise<UnsavedChoice> => {
    // Never stack prompts: a second request while one is open is treated as a cancel.
    if (unsavedResolverRef.current) return Promise.resolve("cancel");
    return new Promise<UnsavedChoice>((resolve) => {
      unsavedResolverRef.current = resolve;
      setUnsavedOpen(true);
    });
  };

  const answerUnsaved = (choice: UnsavedChoice) => {
    const resolve = unsavedResolverRef.current;
    unsavedResolverRef.current = null;
    setUnsavedOpen(false);
    resolve?.(choice);
  };

  /** Returns true when it is safe to replace/close the current document. */
  const confirmDiscardOrSave = async (): Promise<boolean> => {
    if (!hasUnsavedChanges()) return true;
    const choice = await askUnsaved();
    if (choice === "cancel") return false;
    if (choice === "save") return saveDocument(false);
    return true;
  };

  // -------------------------------------------------------------------------
  // Save
  // -------------------------------------------------------------------------

  const saveDocument = async (saveAs: boolean): Promise<boolean> => {
    const api = apiRef.current;
    if (!api || !bridge.isDesktop() || savingRef.current) return false;
    savingRef.current = true;
    // Manual Save / Save As supersedes any pending automatic write.
    cancelAutosaveTimer();
    let outcome: "saved" | "cancelled" | "failed" = "failed";
    try {
      // Let an autosave already in flight finish first, so it can never
      // overwrite this manual save with an older snapshot afterwards.
      const inFlightAutosave = autosavePromiseRef.current;
      if (inFlightAutosave) await inFlightAutosave;

      const snapshot = snapshotScene(api);
      const fingerprintAtSave = contentFingerprint(api);
      if (snapshot === null || fingerprintAtSave === null) {
        showToast("Couldn’t save: the scene could not be serialized.", "error");
        return false;
      }

      let chosenPath: string | null = saveAs ? null : documentPathRef.current;
      if (chosenPath === null) {
        const fallback = ensureExtension(exportBaseName(documentNameRef.current), ".excalidraw");
        // Save As on an existing file pre-fills the dialog with its current path.
        const defaultPath = (saveAs ? documentPathRef.current : null) ?? fallback;
        const picked = await bridge.pickSceneSavePath(defaultPath);
        if (picked === null) {
          outcome = "cancelled";
          return false;
        }
        chosenPath = picked;
      }
      const targetPath: string = chosenPath;

      await bridge.writeScene(targetPath, snapshot);

      clearDirtyTimer();
      baselineFingerprintRef.current = fingerprintAtSave;
      setDocument(targetPath);
      cancelAutosaveTimer();
      lastAutosavedFingerprintRef.current = null;
      autosaveFailureNotifiedRef.current = false;
      try {
        await bridge.autosaveClear();
      } catch (error) {
        console.warn("Could not clear autosave after saving", error);
      }

      // Edits made while the dialog/write was in flight keep the title dirty.
      const latestFingerprint = contentFingerprint(api);
      const changedWhileSaving =
        latestFingerprint !== null && latestFingerprint !== fingerprintAtSave;
      syncDirty(changedWhileSaving);
      if (changedWhileSaving) scheduleAutosaveTimer();

      void bridge
        .recentAdd(targetPath)
        .catch((error) => console.warn("Could not update recent files", error));
      showToast(`Saved ${fileNameFromPath(targetPath)}`);
      outcome = "saved";
      return true;
    } catch (error) {
      showToast(`Couldn’t save: ${describeError(error)}`, "error");
      return false;
    } finally {
      savingRef.current = false;
      // A cancelled Save As dialog must not strand a dirty document without
      // its automatic save; failures stay dirty without retry-looping.
      if (outcome === "cancelled" && hasUnsavedChanges()) scheduleAutosaveTimer();
      void drainQueuedOpen();
    }
  };

  // -------------------------------------------------------------------------
  // New / Open
  // -------------------------------------------------------------------------

  const newDocument = async () => {
    if (!apiRef.current || actionRef.current) return;
    actionRef.current = true;
    try {
      if (!(await confirmDiscardOrSave())) return;
      await clearAutosaveFile();
      applyScene(emptyScene(), { path: null, payloadDirty: false });
    } finally {
      actionRef.current = false;
      void drainQueuedOpen();
    }
  };

  const parseForOpen = (path: string, content: string): ParsedScene | null => {
    try {
      return parseSceneText(content);
    } catch (error) {
      showToast(`Couldn’t open ${fileNameFromPath(path)}: ${describeError(error)}`, "error");
      return null;
    }
  };

  const finishOpen = async (
    path: string,
    scene: ParsedScene,
    addToRecent: boolean,
  ): Promise<boolean> => {
    if (!(await confirmDiscardOrSave())) return false;
    await clearAutosaveFile();
    applyScene(scene, { path, payloadDirty: false });
    if (addToRecent) {
      void bridge
        .recentAdd(path)
        .catch((error) => console.warn("Could not update recent files", error));
    }
    return true;
  };

  /** Open a scene by path (recent files, startup argument, second instance, drag-and-drop). */
  const openPath = async (path: string, addToRecent = true): Promise<boolean> => {
    if (!apiRef.current || !bridge.isDesktop() || actionRef.current) return false;
    actionRef.current = true;
    try {
      let content: string;
      try {
        const file = await bridge.readScene(path);
        content = file.content;
      } catch (error) {
        showToast(`Couldn’t open ${fileNameFromPath(path)}: ${describeError(error)}`, "error");
        return false;
      }
      // Parse before prompting for unsaved changes, so an invalid file never
      // causes the current scene to be discarded.
      const scene = parseForOpen(path, content);
      if (!scene) return false;
      return await finishOpen(path, scene, addToRecent);
    } finally {
      actionRef.current = false;
      void drainQueuedOpen();
    }
  };

  const openFromDialog = async (): Promise<void> => {
    if (!apiRef.current || !bridge.isDesktop() || actionRef.current) return;
    actionRef.current = true;
    try {
      let picked: bridge.PickedScene | null;
      try {
        picked = await bridge.pickSceneToOpen();
      } catch (error) {
        showToast(`Couldn’t open file: ${describeError(error)}`, "error");
        return;
      }
      if (!picked) return;
      const scene = parseForOpen(picked.path, picked.content);
      if (!scene) return;
      await finishOpen(picked.path, scene, true);
    } finally {
      actionRef.current = false;
      void drainQueuedOpen();
    }
  };

  // -------------------------------------------------------------------------
  // Queued external open requests (second instance, drag-and-drop)
  // -------------------------------------------------------------------------

  /** A queued open can run once startup finished and nothing else is in the way. */
  const canProcessQueuedOpen = (): boolean => {
    if (!bridge.isDesktop() || !apiRef.current || !startupReadyRef.current) return false;
    // Never open a file while the window is being closed.
    if (forceCloseRef.current) return false;
    if (actionRef.current || savingRef.current || exportingRef.current || closeFlowRef.current) {
      return false;
    }
    // Unsaved/recovery prompts, and the recent/about overlays, are blocking dialogs.
    if (unsavedResolverRef.current !== null) return false;
    if (recoveryOpenRef.current || recentOpenRef.current || aboutOpenRef.current) return false;
    return true;
  };

  /**
   * Process the queued open request when possible. The queue is a single slot
   * where the newest request wins (last-in wins): a later request replaces an
   * earlier queued path. Requests that arrive while an open is already running
   * are picked up again from `openPath`'s finally block.
   */
  const drainQueuedOpen = async (): Promise<void> => {
    if (queuedOpenRef.current === null || !canProcessQueuedOpen()) return;
    const path = queuedOpenRef.current;
    queuedOpenRef.current = null;
    try {
      await openPath(path, true);
    } finally {
      if (queuedOpenRef.current !== null) void drainQueuedOpen();
    }
  };

  /** Queue an external open request (newest wins) and try to process it now. */
  const queueOpenRequest = (path: string): void => {
    queuedOpenRef.current = path;
    void drainQueuedOpen();
  };

  const openRecentEntry = async (path: string) => {
    setRecentOpen(false);
    await openPath(path, true);
  };

  const openRecentDialog = async () => {
    if (!bridge.isDesktop()) {
      showToast("Recent files are available in the desktop app.");
      return;
    }
    try {
      setRecentEntries(await bridge.recentList());
      setRecentOpen(true);
    } catch (error) {
      showToast(`Couldn’t load recent files: ${describeError(error)}`, "error");
    }
  };

  const clearRecent = async () => {
    try {
      await bridge.recentClear();
      setRecentEntries([]);
    } catch (error) {
      showToast(`Couldn’t clear recent files: ${describeError(error)}`, "error");
    }
  };

  // -------------------------------------------------------------------------
  // PNG / SVG export (Excalidraw's own exporters)
  // -------------------------------------------------------------------------

  const getExportApi = (): ExcalidrawAPI | null => {
    const api = apiRef.current;
    if (!api || !bridge.isDesktop()) return null;
    if (api.getSceneElements().length === 0) {
      showToast("Nothing to export — the canvas is empty.");
      return null;
    }
    return api;
  };

  const buildExportAppState = (api: ExcalidrawAPI): SceneAppState =>
    ({
      ...api.getAppState(),
      exportBackground: true,
      exportWithDarkMode: themeRef.current === "dark",
    }) as SceneAppState;

  const exportPng = async (): Promise<void> => {
    const api = getExportApi();
    if (!api || exportingRef.current) return;
    exportingRef.current = true;
    try {
      const base = exportBaseName(documentNameRef.current);
      const defaultPath = siblingPath(documentPathRef.current, `${base}.png`);
      const targetPath = await bridge.pickExportSavePath({
        title: "Export as PNG",
        defaultPath,
        filterName: "PNG image",
        extension: "png",
      });
      if (targetPath === null) return;

      const blob = await exportToBlob({
        elements: api.getSceneElements(),
        appState: buildExportAppState(api),
        files: api.getFiles(),
        mimeType: "image/png",
      });
      const base64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
      await bridge.writeExport(targetPath, base64);
      showToast(`Exported PNG to ${targetPath}`);
    } catch (error) {
      showToast(`Couldn’t export PNG: ${describeError(error)}`, "error");
    } finally {
      exportingRef.current = false;
      void drainQueuedOpen();
    }
  };

  const exportSvg = async (): Promise<void> => {
    const api = getExportApi();
    if (!api || exportingRef.current) return;
    exportingRef.current = true;
    try {
      const base = exportBaseName(documentNameRef.current);
      const defaultPath = siblingPath(documentPathRef.current, `${base}.svg`);
      const targetPath = await bridge.pickExportSavePath({
        title: "Export as SVG",
        defaultPath,
        filterName: "SVG image",
        extension: "svg",
      });
      if (targetPath === null) return;

      const svg = await exportToSvg({
        elements: api.getSceneElements(),
        appState: buildExportAppState(api),
        files: api.getFiles(),
      });
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const svgText = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`;
      await bridge.writeExport(targetPath, bytesToBase64(new TextEncoder().encode(svgText)));
      showToast(`Exported SVG to ${targetPath}`);
    } catch (error) {
      showToast(`Couldn’t export SVG: ${describeError(error)}`, "error");
    } finally {
      exportingRef.current = false;
      void drainQueuedOpen();
    }
  };

  // -------------------------------------------------------------------------
  // View menu commands (direct Excalidraw API calls)
  // -------------------------------------------------------------------------

  /**
   * Apply an absolute zoom level, clamped to Excalidraw's supported 10%–3000%
   * range and rounded like Excalidraw's own zoom helpers. `captureUpdate: NEVER`
   * keeps this view-only change out of the undo stack.
   */
  const applyZoom = (nextZoom: number) => {
    const api = apiRef.current;
    if (!api) return;
    const clamped = Math.min(VIEW_ZOOM_MAX, Math.max(VIEW_ZOOM_MIN, nextZoom));
    const rounded = Math.round(clamped * 1_000_000) / 1_000_000;
    // AppState.zoom.value is a branded NormalizedZoomValue; the clamp above
    // guarantees the value is inside Excalidraw's valid zoom range.
    const value = rounded as SceneAppState["zoom"]["value"];
    api.updateScene({
      appState: { zoom: { value } },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  };

  const runZoom = (kind: "in" | "out" | "reset" | "fit") => {
    const api = apiRef.current;
    if (!api) return;

    if (kind === "fit") {
      const elements = api.getSceneElements();
      // `scrollToContent([], { fitToContent: true })` has no bounds to fit, so
      // make Zoom to Fit a harmless no-op on an empty canvas.
      if (elements.length === 0) return;
      api.scrollToContent(elements, { fitToContent: true, animate: true });
      return;
    }

    if (kind === "reset") {
      applyZoom(1);
      return;
    }

    // Excalidraw's zoom buttons add/subtract ZOOM_STEP (0.1) from the current
    // value; do the same so the menu and the zoom buttons stay in sync.
    const current = api.getAppState().zoom.value;
    const safeCurrent = Number.isFinite(current) ? current : 1;
    applyZoom(kind === "in" ? safeCurrent + VIEW_ZOOM_STEP : safeCurrent - VIEW_ZOOM_STEP);
  };

  // -------------------------------------------------------------------------
  // Window close (X button and File > Exit)
  // -------------------------------------------------------------------------

  const requestCloseFlow = async () => {
    if (!bridge.isDesktop() || closeFlowRef.current) return;
    closeFlowRef.current = true;
    try {
      if (!hasUnsavedChanges()) {
        await clearAutosaveFile();
        forceCloseRef.current = true;
        await bridge.closeWindow();
        return;
      }

      // File-backed documents: give a pending autosave a chance to land first.
      // If it succeeds and nothing changed during the write, there is nothing
      // left to ask about and the window can close without a prompt.
      if (documentPathRef.current !== null) {
        const flushed = await flushAutosave({ fromClose: true });
        if (flushed && !hasUnsavedChanges()) {
          await clearAutosaveFile();
          forceCloseRef.current = true;
          await bridge.closeWindow();
          return;
        }
      }

      const choice = await askUnsaved();
      if (choice === "cancel") return;
      if (choice === "save") {
        const saved = await saveDocument(false);
        // If saving failed/cancelled, or the scene changed while saving, stay open.
        if (!saved || hasUnsavedChanges()) return;
      } else {
        await clearAutosaveFile();
      }

      forceCloseRef.current = true;
      await bridge.closeWindow();
    } catch (error) {
      forceCloseRef.current = false;
      showToast(`Couldn’t close the window: ${describeError(error)}`, "error");
    } finally {
      closeFlowRef.current = false;
      // No-op while the window is actually closing (forceCloseRef is set).
      void drainQueuedOpen();
    }
  };

  // -------------------------------------------------------------------------
  // Startup + autosave recovery
  // -------------------------------------------------------------------------

  const takePendingOpenSafely = async (): Promise<string | null> => {
    try {
      return await bridge.takePendingOpen();
    } catch (error) {
      console.warn("Could not read the pending file request", error);
      return null;
    }
  };

  /**
   * Consume the Rust pending-open slot and open it — or queue it while a prompt,
   * dialog, or another action is in progress. The slot is always consumed so a
   * second-instance request cannot be lost; draining happens when the blocking
   * action finishes.
   */
  const openPendingFile = async () => {
    if (!bridge.isDesktop()) return;
    const pending = await takePendingOpenSafely();
    if (pending) queueOpenRequest(pending);
    else void drainQueuedOpen();
  };

  const startBlank = async (clearAutosave: boolean) => {
    if (clearAutosave) await clearAutosaveFile();
    applyScene(emptyScene(), { path: null, payloadDirty: false });
  };

  /** Keep the recovery prompt ref and state in lockstep for synchronous gates. */
  const setRecoveryPrompt = (open: boolean) => {
    recoveryOpenRef.current = open;
    setRecoveryOpen(open);
  };

  const runBootstrap = async () => {
    if (!bridge.isDesktop()) {
      // Plain browser dev: just give Excalidraw an empty, clean scene.
      applyScene(emptyScene(), { path: null, payloadDirty: false });
      return;
    }

    let record: bridge.AutosaveRecord | null = null;
    try {
      record = await bridge.autosaveRead();
    } catch (error) {
      console.warn("Could not read autosave", error);
      await clearAutosaveFile();
    }

    if (record) {
      try {
        const scene = parseSceneText(record.scene);
        pendingRecoveryRef.current = { record, scene };
        setRecoveryPrompt(true);
        return;
      } catch (error) {
        console.warn("Discarding invalid autosave", error);
        await clearAutosaveFile();
      }
    }

    autosaveEnabledRef.current = true;
    await startBlank(true);
    // Menu commands and queued opens stay gated until startup has a scene.
    startupReadyRef.current = true;
    await openPendingFile();
  };

  /**
   * Resolve the recovery prompt. `actionRef` is held from the click until the
   * recovered/blank scene is on screen and any pending request has been queued,
   * so listeners see the recovery gate as closed but cannot open a file
   * underneath the resolution. The finally block releases the gate and drains.
   */
  const resolveRecoveryRestore = async () => {
    if (actionRef.current) return;
    actionRef.current = true;
    try {
      const pending = pendingRecoveryRef.current;
      pendingRecoveryRef.current = null;
      setRecoveryPrompt(false);
      autosaveEnabledRef.current = true;
      if (!pending) return;

      const recoveredPath =
        pending.record.documentPath && bridge.isDesktop() ? pending.record.documentPath : null;
      applyScene(pending.scene, { path: recoveredPath, payloadDirty: true });
      // Consume any pending open request while the gate is held; it stays
      // queued and opens below (with an unsaved-changes prompt, because the
      // restored work is dirty).
      await openPendingFile();
    } finally {
      startupReadyRef.current = true;
      actionRef.current = false;
      void drainQueuedOpen();
    }
  };

  const resolveRecoveryDiscard = async () => {
    if (actionRef.current) return;
    actionRef.current = true;
    try {
      pendingRecoveryRef.current = null;
      setRecoveryPrompt(false);
      autosaveEnabledRef.current = true;
      await startBlank(true);
      // Consume pending / queued opens only after the blank scene is applied.
      await openPendingFile();
    } finally {
      startupReadyRef.current = true;
      actionRef.current = false;
      void drainQueuedOpen();
    }
  };

  // -------------------------------------------------------------------------
  // Native menu + desktop event routing
  // -------------------------------------------------------------------------

  const handleMenuAction = (action: string) => {
    const isHelpAction = action === "help.about" || action === "help.github";
    // Document commands need the mounted editor, a finished startup, and no open
    // recovery prompt; Help/About stay available. Open requests arriving during
    // recovery are queued by the open-file/drop handlers instead of applied here.
    if (!isHelpAction && (!apiRef.current || !startupReadyRef.current || recoveryOpenRef.current)) {
      return;
    }
    switch (action) {
      case "file.new":
        void newDocument();
        break;
      case "file.open":
        void openFromDialog();
        break;
      case "file.recent":
        void openRecentDialog();
        break;
      case "file.save":
        void saveDocument(false);
        break;
      case "file.save-as":
        void saveDocument(true);
        break;
      case "file.export-png":
        void exportPng();
        break;
      case "file.export-svg":
        void exportSvg();
        break;
      case "file.exit":
        void requestCloseFlow();
        break;
      case "view.zoom-in":
        runZoom("in");
        break;
      case "view.zoom-out":
        runZoom("out");
        break;
      case "view.zoom-reset":
        runZoom("reset");
        break;
      case "view.zoom-fit":
        runZoom("fit");
        break;
      case "help.github":
        void bridge
          .openExternalUrl(EXCALIDRAW_GITHUB_URL)
          .catch((error) => showToast(`Couldn’t open the link: ${describeError(error)}`, "error"));
        break;
      case "help.about":
        setAboutOpen(true);
        break;
      default:
        console.warn("Unknown menu action", action);
    }
  };

  // Latest overlay state for synchronous queued-open gating.
  recentOpenRef.current = recentOpen;
  aboutOpenRef.current = aboutOpen;

  // The listeners are registered once; they always call the latest closures.
  actionsRef.current = {
    menu: handleMenuAction,
    openFile: () => {
      void openPendingFile();
    },
    drop: (paths: string[]) => {
      const scenePath = paths.find((path) => isExcalidrawPath(path));
      if (!scenePath) {
        if (paths.length > 0) {
          showToast("Only .excalidraw files can be opened by dragging them onto the window.");
        }
        return;
      }
      // Never drop a drop: open now, or queue it while a prompt/dialog is up.
      queueOpenRequest(scenePath);
    },
    closeRequest: (preventDefault: () => void) => {
      if (forceCloseRef.current) return;
      // Synchronous check: catches edits made within the dirty-debounce window.
      if (!hasUnsavedChanges()) return;
      preventDefault();
      void requestCloseFlow();
    },
  };

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  // Window title: "filename — Excalidraw", or "● filename — Excalidraw" when dirty.
  useEffect(() => {
    const title = formatWindowTitle(documentName, dirty);
    void bridge
      .setWindowTitle(title)
      .catch((error) => console.warn("Could not set the window title", error));
  }, [documentName, dirty]);

  // Boot the editor once the Excalidraw API is available.
  useEffect(() => {
    if (!apiReady || bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    void runBootstrap();
    // runBootstrap only reads refs and stable setters; it must run exactly once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiReady]);

  // Desktop-only listeners: native menu, second-instance open requests, OS file
  // drops, and the window close button.
  useEffect(() => {
    if (!bridge.isDesktop()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const register = (promise: Promise<() => void>) => {
      void promise
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch((error) => console.warn("Could not register a desktop listener", error));
    };

    register(bridge.onMenuAction((action) => actionsRef.current.menu(action)));
    register(bridge.onOpenFileRequest(() => actionsRef.current.openFile()));
    register(bridge.onFileDrop((paths) => actionsRef.current.drop(paths)));
    register(
      bridge.onWindowCloseRequested((preventDefault) =>
        actionsRef.current.closeRequest(preventDefault),
      ),
    );

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) {
        try {
          unlisten();
        } catch (error) {
          console.warn("Could not remove a desktop listener", error);
        }
      }
    };
  }, []);

  // Retry queued external opens whenever a blocking overlay closes. Action
  // flows also drain from their finally blocks; this covers dialog-only
  // closures (recent files, about) and is a safety net for the prompts.
  useEffect(() => {
    if (unsavedOpen || recoveryOpen || recentOpen || aboutOpen) return;
    void drainQueuedOpen();
    // drainQueuedOpen only reads refs and stable helpers; run on dialog changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsavedOpen, recoveryOpen, recentOpen, aboutOpen]);

  // Plain-browser dev only: warn before closing a tab with unsaved edits.
  useEffect(() => {
    if (bridge.isDesktop()) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedChanges]);

  const recovery = recoveryOpen ? pendingRecoveryRef.current : null;
  const recoveryFileName =
    recovery?.record.documentPath ? fileNameFromPath(recovery.record.documentPath) : UNTITLED_NAME;

  return (
    <>
      <ExcalidrawHost theme={theme} onApiReady={handleApiReady} onChange={handleChange} />

      {unsavedOpen && <UnsavedDialog fileName={documentName} onChoose={answerUnsaved} />}

      {recoveryOpen && recovery && (
        <RecoveryDialog
          record={recovery.record}
          fileName={recoveryFileName}
          onRestore={() => {
            void resolveRecoveryRestore();
          }}
          onDiscard={() => {
            void resolveRecoveryDiscard();
          }}
        />
      )}

      {recentOpen && (
        <RecentDialog
          entries={recentEntries}
          onOpen={(path) => {
            void openRecentEntry(path);
          }}
          onClear={() => {
            void clearRecent();
          }}
          onClose={() => setRecentOpen(false)}
        />
      )}

      {aboutOpen && <AboutDialog version={APP_VERSION} onClose={() => setAboutOpen(false)} />}

      {toast && <Toast toast={toast} onDismiss={dismissToast} />}
    </>
  );
}
