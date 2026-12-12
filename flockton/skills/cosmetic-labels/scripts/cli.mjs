// Copy of shared/cli.mjs in the flockton-claude repo: edit that one and run tools/sync-shared.mjs.
// Command-line plumbing shared by the Flockton skill scripts: options, reading
// files people upload, and the one-line JSON report Claude reads back.
// tools/sync-shared.mjs copies it into each skill.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";

/**
 * Reads --name value options. Unknown options stop the script with a
 * message, so a typo never silently prints the wrong thing.
 * @param {Record<string, {type: "string"|"boolean", multiple?: boolean}>} options
 */
export function args(options) {
  try {
    return parseArgs({ options, allowPositionals: false, strict: true }).values;
  } catch (err) {
    fail(`${/** @type {Error} */ (err).message}. Run with --help to see the options.`);
  }
}

/**
 * Stops with a plain-words error as JSON on stdout (exit code 1).
 * @param {string} message
 * @returns {never}
 */
export function fail(message) {
  process.stdout.write(`${JSON.stringify({ ok: false, error: message }, null, 2)}\n`);
  process.exit(1);
}

/**
 * Prints the result for Claude to read and explain.
 * @param {object} result
 */
export function report(result) {
  process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
}

/**
 * A file's bytes, or a clear error.
 * @param {string|undefined} path
 * @param {string} what what the file is, for the message
 */
export function readBytes(path, what) {
  if (!path) fail(`Give the ${what} file.`);
  try {
    return readFileSync(resolve(path));
  } catch (err) {
    fail(`Couldn't open the ${what} file ${path}: ${/** @type {Error} */ (err).message}`);
  }
}

/**
 * Reads a JSON file.
 * @param {string|undefined} path
 * @param {string} what
 */
export function readJson(path, what) {
  const text = readBytes(path, what).toString("utf8").replace(/^﻿/, "");
  try {
    return JSON.parse(text);
  } catch (err) {
    fail(`The ${what} file isn't valid JSON: ${/** @type {Error} */ (err).message}`);
  }
}

/**
 * Writes an output file, making its folder first.
 * @param {string} path
 * @param {Uint8Array|string} data
 * @returns {string} the full path written
 */
export function writeOut(path, data) {
  const full = resolve(path);
  try {
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, data);
  } catch (err) {
    fail(`Couldn't save ${full}: ${/** @type {Error} */ (err).message}`);
  }
  return full;
}

/**
 * Prints the usage text and exits when --help is given.
 * @param {{help?: boolean}} values
 * @param {string} text
 */
export function helpIf(values, text) {
  if (!values.help) return;
  process.stdout.write(`${text.trim()}\n`);
  process.exit(0);
}

/**
 * Reads "field=Heading,field2=Other heading" column choices.
 * @param {string|undefined} s
 * @returns {Record<string, string|null>}
 */
export function parseColumns(s) {
  /** @type {Record<string, string|null>} */
  const out = {};
  if (!s) return out;
  for (const part of s.split(/,(?=\s*\w+\s*=)/)) {
    const eq = part.indexOf("=");
    if (eq < 0) fail(`Couldn't read the column choice "${part}". Write it as field=Column heading.`);
    const value = part.slice(eq + 1).trim();
    out[part.slice(0, eq).trim()] = value === "" || value.toLowerCase() === "none" ? null : value;
  }
  return out;
}

/**
 * A number option within limits, or the default.
 * @param {string|undefined} v
 * @param {number} dflt
 * @param {number} min
 * @param {number} max
 * @param {string} name for the error message
 */
export function number(v, dflt, min, max, name) {
  if (v === undefined || v === "") return dflt;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail(`--${name} must be a number from ${min} to ${max} (got "${v}").`);
  return n;
}
