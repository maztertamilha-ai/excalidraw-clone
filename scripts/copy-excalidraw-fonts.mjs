#!/usr/bin/env node
// Copies Excalidraw's runtime font files from node_modules into app/public/fonts
// so the desktop app can load them offline (see src/main.tsx: EXCALIDRAW_ASSET_PATH).
//
// Usage: node scripts/copy-excalidraw-fonts.mjs [--strict]
//   --strict  exit non-zero when the fonts cannot be found (used by dev/build).
// Without --strict (postinstall) a missing package only prints a warning.

import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(scriptDir, "..");
const packageDir = join(projectRoot, "app", "node_modules", "@excalidraw", "excalidraw");
const destination = join(projectRoot, "app", "public", "fonts");
const strict = process.argv.includes("--strict");

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function countFontFiles(dir) {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += countFontFiles(join(dir, entry.name));
    else if (/\.(woff2?|ttf|otf)$/i.test(entry.name)) count += 1;
  }
  return count;
}

function findFontsDirectory(root) {
  // Layouts used by @excalidraw/excalidraw releases, newest first.
  const preferred = ["dist/prod/fonts", "dist/dev/fonts", "dist/fonts", "fonts"].map((candidate) =>
    join(root, candidate),
  );
  for (const candidate of preferred) {
    if (isDirectory(candidate) && countFontFiles(candidate) > 0) return candidate;
  }

  // Fallback: breadth-first search for a "fonts" folder that actually contains fonts.
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth > 6) continue;
    for (const entry of readdirSync(current.dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) {
        continue;
      }
      const child = join(current.dir, entry.name);
      if (entry.name === "fonts" && countFontFiles(child) > 0) return child;
      queue.push({ dir: child, depth: current.depth + 1 });
    }
  }
  return null;
}

function failOrWarn(message) {
  const text = `[fonts] ${message}`;
  if (strict) {
    console.error(`${text}\nRun "pnpm install" in app/ first so @excalidraw/excalidraw is available.`);
    process.exitCode = 1;
  } else {
    console.warn(`${text} (skipped; run "pnpm fonts" after installing dependencies)`);
  }
}

if (!isDirectory(packageDir)) {
  failOrWarn(`Excalidraw package not found at ${relative(projectRoot, packageDir)}.`);
} else {
  const source = findFontsDirectory(packageDir);
  if (!source) {
    failOrWarn(
      `No "fonts" folder with font files was found inside ${relative(projectRoot, packageDir)}; the Excalidraw package layout may have changed.`,
    );
  } else {
    rmSync(destination, { recursive: true, force: true });
    mkdirSync(destination, { recursive: true });
    cpSync(source, destination, { recursive: true });
    const copied = countFontFiles(destination);
    if (copied === 0) {
      failOrWarn("Font files were not copied.");
    } else {
      console.log(
        `[fonts] Copied ${copied} font files from ${relative(packageDir, source) || "fonts"} to app/public/fonts.`,
      );
    }
  }
}
