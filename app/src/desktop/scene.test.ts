import { describe, expect, it } from "vitest";

import {
  bytesToBase64,
  defaultViewBackgroundColor,
  ensureExtension,
  exportBaseName,
  fileNameFromPath,
  formatClockTime,
  formatWindowTitle,
  isExcalidrawPath,
  parseSceneText,
  sanitizeSceneAppState,
  siblingPath,
} from "./scene";

const MINIMAL_SCENE = JSON.stringify({
  type: "excalidraw",
  version: 2,
  elements: [],
  appState: {},
  files: {},
});

describe("parseSceneText", () => {
  it("parses a minimal scene", () => {
    const scene = parseSceneText(MINIMAL_SCENE);
    expect(scene.elements).toEqual([]);
    expect(scene.appState).toEqual({});
    expect(scene.files).toEqual({});
  });

  it("rejects invalid JSON", () => {
    expect(() => parseSceneText("{ not json")).toThrow(/not valid JSON/i);
  });

  it("rejects JSON that is not an object", () => {
    expect(() => parseSceneText("[]")).toThrow(/not an Excalidraw scene/i);
    expect(() => parseSceneText("null")).toThrow(/not an Excalidraw scene/i);
  });

  it("rejects scenes with the wrong type", () => {
    expect(() => parseSceneText(JSON.stringify({ type: "other", elements: [] }))).toThrow(
      /not an Excalidraw scene/i,
    );
  });

  it("rejects scenes without an elements list", () => {
    expect(() => parseSceneText(JSON.stringify({ type: "excalidraw" }))).toThrow(
      /not an Excalidraw scene/i,
    );
    expect(() => parseSceneText(JSON.stringify({ type: "excalidraw", elements: {} }))).toThrow(
      /not an Excalidraw scene/i,
    );
  });

  it("rejects non-object element entries", () => {
    expect(() =>
      parseSceneText(JSON.stringify({ type: "excalidraw", elements: ["nope"] })),
    ).toThrow(/not an Excalidraw scene/i);
  });

  it("rejects elements without a non-empty string id and type", () => {
    const withElements = (elements: unknown[]) =>
      JSON.stringify({ type: "excalidraw", elements });

    expect(() => parseSceneText(withElements([{}]))).toThrow(/not an Excalidraw scene/i);
    expect(() => parseSceneText(withElements([{ id: "a" }]))).toThrow(
      /not an Excalidraw scene/i,
    );
    expect(() => parseSceneText(withElements([{ type: "rectangle" }]))).toThrow(
      /not an Excalidraw scene/i,
    );
    expect(() => parseSceneText(withElements([{ id: "", type: "rectangle" }]))).toThrow(
      /not an Excalidraw scene/i,
    );
    expect(() => parseSceneText(withElements([{ id: "a", type: "" }]))).toThrow(
      /not an Excalidraw scene/i,
    );
    expect(() => parseSceneText(withElements([{ id: "a", type: 7 }]))).toThrow(
      /not an Excalidraw scene/i,
    );

    // Minimal valid elements, including element kinds added in future versions.
    expect(() =>
      parseSceneText(
        withElements([
          { id: "a", type: "rectangle" },
          { id: "b", type: "future-element" },
        ]),
      ),
    ).not.toThrow();
  });

  it("keeps valid files and drops invalid ones", () => {
    const scene = parseSceneText(
      JSON.stringify({
        type: "excalidraw",
        elements: [],
        files: {
          "file-1": { id: "file-1", mimeType: "image/png", dataURL: "data:image/png;base64,AA==" },
          "file-2": "garbage",
        },
      }),
    );
    expect(Object.keys(scene.files)).toEqual(["file-1"]);
  });

  it("does not carry unsafe appState fields from the file", () => {
    const scene = parseSceneText(
      JSON.stringify({
        type: "excalidraw",
        elements: [],
        appState: {
          viewBackgroundColor: "#fffbe6",
          scrollX: 12,
          theme: "dark",
          collaborators: [{ id: "intruder" }],
          selectedElementIds: { evil: true },
          openDialog: "export",
        },
      }),
    );
    expect(scene.appState).toEqual({ viewBackgroundColor: "#fffbe6", scrollX: 12 });
  });
});

describe("sanitizeSceneAppState", () => {
  it("keeps known keys and a valid zoom", () => {
    expect(
      sanitizeSceneAppState({
        viewBackgroundColor: "#121212",
        gridSize: 20,
        zoom: { value: 1.5 },
        currentItemFontFamily: 5,
        scrollY: 40,
      }),
    ).toEqual({
      viewBackgroundColor: "#121212",
      gridSize: 20,
      zoom: { value: 1.5 },
      currentItemFontFamily: 5,
      scrollY: 40,
    });
  });

  it("drops a malformed zoom and non-finite numbers", () => {
    expect(sanitizeSceneAppState({ zoom: "huge", scrollX: Number.NaN, gridSize: Number.POSITIVE_INFINITY })).toEqual(
      {},
    );
    expect(sanitizeSceneAppState({ zoom: { value: Number.NaN } })).toEqual({});
  });
});

describe("window title", () => {
  it("formats a clean and dirty title", () => {
    expect(formatWindowTitle("flow.excalidraw", false)).toBe("flow.excalidraw — Excalidraw");
    expect(formatWindowTitle("flow.excalidraw", true)).toBe("● flow.excalidraw — Excalidraw");
  });

  it("falls back to Untitled for an empty name", () => {
    expect(formatWindowTitle("   ", false)).toBe("Untitled — Excalidraw");
  });
});

describe("autosave clock time", () => {
  it("formats local hours and minutes with two digits", () => {
    expect(formatClockTime(new Date(2026, 0, 2, 9, 5))).toBe("09:05");
    expect(formatClockTime(new Date(2026, 0, 2, 23, 59))).toBe("23:59");
    expect(formatClockTime(new Date(2026, 0, 2, 0, 0))).toBe("00:00");
  });
});

describe("path helpers", () => {
  it("extracts file names from POSIX and Windows paths", () => {
    expect(fileNameFromPath("/home/me/diagrams/flow.excalidraw")).toBe("flow.excalidraw");
    expect(fileNameFromPath("C:\\Users\\me\\diagrams\\flow.excalidraw")).toBe("flow.excalidraw");
    expect(fileNameFromPath("flow.excalidraw")).toBe("flow.excalidraw");
    expect(fileNameFromPath("/")).toBe("Untitled");
    expect(fileNameFromPath("")).toBe("Untitled");
  });

  it("computes export base names", () => {
    expect(exportBaseName("flow.excalidraw")).toBe("flow");
    expect(exportBaseName("Flow.EXCALIDRAW")).toBe("Flow");
    expect(exportBaseName("Untitled")).toBe("Untitled");
    expect(exportBaseName(".excalidraw")).toBe("Untitled");
  });

  it("ensures extensions without duplicating them", () => {
    expect(ensureExtension("/tmp/flow", ".excalidraw")).toBe("/tmp/flow.excalidraw");
    expect(ensureExtension("/tmp/flow.excalidraw", ".excalidraw")).toBe("/tmp/flow.excalidraw");
    expect(ensureExtension("C:\\tmp\\Flow.EXCALIDRAW", ".excalidraw")).toBe("C:\\tmp\\Flow.EXCALIDRAW");
    expect(ensureExtension("diagram", "png")).toBe("diagram.png");
  });

  it("builds sibling paths for both path styles", () => {
    expect(siblingPath("/home/me/diagrams/flow.excalidraw", "flow.png")).toBe("/home/me/diagrams/flow.png");
    expect(siblingPath("C:\\diagrams\\flow.excalidraw", "flow.svg")).toBe("C:\\diagrams\\flow.svg");
    expect(siblingPath(null, "Untitled.png")).toBe("Untitled.png");
    expect(siblingPath("flow.excalidraw", "flow.png")).toBe("flow.png");
  });

  it("recognises scene paths case-insensitively", () => {
    expect(isExcalidrawPath("/tmp/flow.excalidraw")).toBe(true);
    expect(isExcalidrawPath("C:\\tmp\\Flow.EXCALIDRAW")).toBe(true);
    expect(isExcalidrawPath("/tmp/flow.png")).toBe(false);
    expect(isExcalidrawPath("/tmp/excalidraw")).toBe(false);
  });
});

describe("base64 encoding", () => {
  it("round-trips short and multi-chunk payloads", () => {
    const short = new TextEncoder().encode("hello");
    expect(bytesToBase64(short)).toBe("aGVsbG8=");

    const long = new Uint8Array(70_000);
    for (let index = 0; index < long.length; index += 1) long[index] = index % 251;
    const decoded = atob(bytesToBase64(long));
    expect(decoded.length).toBe(long.length);
    expect(decoded.charCodeAt(0)).toBe(long[0]);
    expect(decoded.charCodeAt(40_000)).toBe(long[40_000]);
    expect(decoded.charCodeAt(long.length - 1)).toBe(long[long.length - 1]);
  });

  it("encodes an empty payload", () => {
    expect(bytesToBase64(new Uint8Array())).toBe("");
  });
});

describe("defaultViewBackgroundColor", () => {
  it("uses a dark canvas in dark mode", () => {
    expect(defaultViewBackgroundColor("dark")).toBe("#121212");
    expect(defaultViewBackgroundColor("light")).toBe("#ffffff");
  });
});
