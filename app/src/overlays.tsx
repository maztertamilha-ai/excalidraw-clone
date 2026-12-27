import { useEffect, useRef, type ReactNode } from "react";

import type { AutosaveRecord, RecentEntry } from "./desktop/bridge";

export type UnsavedChoice = "save" | "discard" | "cancel";
export type ToastKind = "info" | "error";

export interface ToastMessage {
  id: number;
  message: string;
  kind: ToastKind;
}

function formatTimestamp(milliseconds: number): string {
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

interface ModalProps {
  children: ReactNode;
  labelledBy: string;
  onEscape?: () => void;
}

/**
 * Accessible-enough modal used for the few dialogs the app owns. Excalidraw's
 * own menus and dialogs are untouched; this overlay only appears when the user
 * opened a file, closed a dirty document, etc.
 */
function Modal({ children, labelledBy, onEscape }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // If an element inside already grabbed focus via autoFocus, keep it.
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
    return () => {
      previous?.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !escapeRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      escapeRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div className="exd-overlay">
      <div
        className="exd-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        ref={dialogRef}
      >
        {children}
      </div>
    </div>
  );
}

export function UnsavedDialog({
  fileName,
  onChoose,
}: {
  fileName: string;
  onChoose: (choice: UnsavedChoice) => void;
}) {
  return (
    <Modal labelledBy="exd-unsaved-title" onEscape={() => onChoose("cancel")}>
      <h2 id="exd-unsaved-title">Save changes to “{fileName}”?</h2>
      <p>Your changes will be lost if you don’t save them.</p>
      <div className="exd-actions">
        <button type="button" className="exd-btn" onClick={() => onChoose("cancel")}>
          Cancel
        </button>
        <button type="button" className="exd-btn exd-btn--danger" onClick={() => onChoose("discard")}>
          Don’t Save
        </button>
        <button
          type="button"
          className="exd-btn exd-btn--primary"
          onClick={() => onChoose("save")}
          autoFocus
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

export function RecoveryDialog({
  record,
  fileName,
  onRestore,
  onDiscard,
}: {
  record: AutosaveRecord;
  fileName: string;
  onRestore: () => void;
  onDiscard: () => void;
}) {
  const savedAt = record.savedAt ? formatTimestamp(record.savedAt) : "";
  return (
    <Modal labelledBy="exd-recovery-title">
      <h2 id="exd-recovery-title">Recover unsaved changes?</h2>
      <p>
        Excalidraw found unsaved changes to <span className="exd-file">{fileName}</span> from a
        previous session{savedAt ? ` (autosaved ${savedAt})` : ""}. Restore them or discard them and
        start fresh.
      </p>
      <div className="exd-actions">
        <button type="button" className="exd-btn exd-btn--danger" onClick={onDiscard}>
          Discard
        </button>
        <button type="button" className="exd-btn exd-btn--primary" onClick={onRestore} autoFocus>
          Restore changes
        </button>
      </div>
    </Modal>
  );
}

export function RecentDialog({
  entries,
  onOpen,
  onClear,
  onClose,
}: {
  entries: RecentEntry[];
  onOpen: (path: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  return (
    <Modal labelledBy="exd-recent-title" onEscape={onClose}>
      <h2 id="exd-recent-title">Recent files</h2>
      {entries.length === 0 ? (
        <p className="exd-empty">No recent files yet. Files you open or save will appear here.</p>
      ) : (
        <ul className="exd-list">
          {entries.map((entry) => (
            <li key={entry.path}>
              <button
                type="button"
                className="exd-list-item"
                title={entry.path}
                onClick={() => onOpen(entry.path)}
              >
                <span className="exd-list-name">{entry.name}</span>
                <span className="exd-list-path">{entry.path}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="exd-actions">
        <button
          type="button"
          className="exd-btn exd-btn--danger"
          onClick={onClear}
          disabled={entries.length === 0}
        >
          Clear list
        </button>
        <button type="button" className="exd-btn" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
    </Modal>
  );
}

export function AboutDialog({ version, onClose }: { version: string; onClose: () => void }) {
  return (
    <Modal labelledBy="exd-about-title" onEscape={onClose}>
      <h2 id="exd-about-title">Excalidraw Desktop</h2>
      <p>
        Version {version}. A desktop wrapper around the official open-source Excalidraw editor.
      </p>
      <ul className="exd-about-list">
        <li>
          <strong>Editor:</strong> @excalidraw/excalidraw 0.18.1 (MIT License, © Excalidraw authors)
        </li>
        <li>
          <strong>Shell:</strong> Tauri 2 · React 19 · Vite · TypeScript
        </li>
        <li>
          <strong>Privacy:</strong> scenes stay on this computer. No accounts, telemetry, CDNs, or
          collaboration services.
        </li>
      </ul>
      <div className="exd-actions">
        <button type="button" className="exd-btn exd-btn--primary" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
    </Modal>
  );
}

export function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: (id: number) => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(
      () => onDismiss(toast.id),
      toast.kind === "error" ? 6000 : 3500,
    );
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <div
      className={`exd-toast${toast.kind === "error" ? " exd-toast--error" : ""}`}
      role={toast.kind === "error" ? "alert" : "status"}
    >
      {toast.message}
    </div>
  );
}
