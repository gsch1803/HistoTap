/**
 * In-game day order: easy, easy, medium, hard, hard.
 * Multi-difficulty cards keep the difficulty they were assigned when the day
 * was assembled; we only reorder presentation.
 */

import { DIFFICULTY_PATTERN } from "./config.js";

/**
 * Stable reorder of five items into DIFFICULTY_PATTERN by assigned difficulty.
 * Leftovers (missing/wrong difficulty) keep relative order at the end.
 *
 * @template {{ difficulty?: string, assignedDifficulty?: string }} T
 * @param {T[]} items
 * @param {readonly string[]} [pattern]
 * @returns {T[]}
 */
export function orderItemsByDifficultyPattern(
  items,
  pattern = DIFFICULTY_PATTERN
) {
  if (!Array.isArray(items) || items.length === 0) return [];
  /** @type {{ item: T, i: number }[]} */
  const remaining = items.map((item, i) => ({ item, i }));
  /** @type {T[]} */
  const out = [];

  for (const need of pattern) {
    const want = String(need || "").toLowerCase();
    const idx = remaining.findIndex((r) => {
      const d = String(
        r.item.assignedDifficulty || r.item.difficulty || ""
      ).toLowerCase();
      return d === want;
    });
    if (idx >= 0) {
      out.push(remaining.splice(idx, 1)[0].item);
    }
  }
  for (const r of remaining) out.push(r.item);
  return out;
}

/**
 * True when item difficulties already match the pattern (length-aware).
 * @param {Array<{ difficulty?: string, assignedDifficulty?: string }>} items
 * @param {readonly string[]} [pattern]
 */
export function matchesDifficultyPattern(items, pattern = DIFFICULTY_PATTERN) {
  if (!Array.isArray(items) || items.length !== pattern.length) return false;
  for (let i = 0; i < pattern.length; i++) {
    const d = String(
      items[i]?.assignedDifficulty || items[i]?.difficulty || ""
    ).toLowerCase();
    if (d !== pattern[i]) return false;
  }
  return true;
}
