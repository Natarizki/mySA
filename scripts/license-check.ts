/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * G10: every source file must carry the MPL-2.0 SPDX identifier.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MARKER = "SPDX-License-Identifier: MPL-2.0";

const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".hpp",
]);

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".cache",
  "vendor",
  "coverage",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".github") {
      if (entry.isDirectory()) continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, out);
    } else if (SOURCE_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf(".")))) {
      out.push(full);
    }
  }
  return out;
}

const files = walk(ROOT);
const missing: string[] = [];

for (const file of files) {
  const head = readFileSync(file, "utf8").slice(0, 2048);
  if (!head.includes(MARKER)) missing.push(relative(ROOT, file));
}

if (missing.length > 0) {
  console.error(`license-check: ${missing.length} file(s) missing "${MARKER}"`);
  for (const file of missing) console.error(`  - ${file}`);
  process.exit(1);
}

console.log(`license-check: ${files.length} source file(s) OK`);
