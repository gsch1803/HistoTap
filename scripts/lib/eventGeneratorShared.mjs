/**
 * Shared helpers for HistoTap taste-fit event generation.
 * Node CLI entry — re-exports Worker-safe core + fs helpers.
 */

import fs from "node:fs";
import path from "node:path";

export * from "./eventGeneratorCore.mjs";

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

export function writeText(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text.endsWith("\n") ? text : text + "\n", "utf8");
}
