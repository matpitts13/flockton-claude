// Copies the shared modules into every skill that uses them. Each skill must
// be complete on its own, because Claude loads one skill folder at a time.
// Run after changing anything in shared/:  node tools/sync-shared.mjs
// With --check it only reports copies that differ (the tests use this).

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Which shared files each skill needs. */
export const USES = {
  "packing-slips": ["pdf.mjs", "cli.mjs", "csv.mjs"],
  "barcode-labels": ["pdf.mjs", "cli.mjs", "csv.mjs"],
  "cosmetic-labels": ["pdf.mjs", "cli.mjs"],
  "thank-you-stickers": ["pdf.mjs", "cli.mjs"],
  "expense-report": ["cli.mjs", "csv.mjs"],
};

const HEADER = "// Copy of shared/{file} in the flockton-claude repo: edit that one and run tools/sync-shared.mjs.\n";

/** @returns {string[]} skill files that are missing or out of date */
export function stale() {
  const out = [];
  for (const [skill, files] of Object.entries(USES)) {
    for (const f of files) {
      const want = HEADER.replace("{file}", f) + readFileSync(join(root, "shared", f), "utf8");
      const dest = join(root, "flockton", "skills", skill, "scripts", f);
      if (!existsSync(dest) || readFileSync(dest, "utf8") !== want) out.push(dest);
    }
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes("--check");
  const list = stale();
  if (check) {
    for (const f of list) console.log(`out of date: ${f}`);
    process.exit(list.length ? 1 : 0);
  }
  for (const [skill, files] of Object.entries(USES)) {
    for (const f of files) {
      const dest = join(root, "flockton", "skills", skill, "scripts", f);
      writeFileSync(dest, HEADER.replace("{file}", f) + readFileSync(join(root, "shared", f), "utf8"));
    }
  }
  console.log(`Updated ${list.length} file(s).`);
}
