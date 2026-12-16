/**
 * Anecdote A/B helpers.
 *
 * Event shape (forward-compatible):
 *   story: string                  — legacy single anecdote (becomes variant "default")
 *   anecdoteExperiment?: string    — optional experiment key (defaults to item.id)
 *   anecdotes?: { id, text|story }[] — 2+ variants for A/B; when present, these win
 *
 * Assignment is sticky per player + experiment key (deterministic hash), and
 * play state also stores the chosen id so refresh mid-reveal cannot flip.
 */

import { hashString } from "./range.js";

/**
 * @typedef {{ id: string, text: string }} AnecdoteVariant
 */

/**
 * @param {object | null | undefined} item
 * @returns {AnecdoteVariant[]}
 */
export function listAnecdoteVariants(item) {
  const out = [];
  const rows = Array.isArray(item?.anecdotes) ? item.anecdotes : [];
  const seen = new Set();
  for (const row of rows) {
    const id = String(row?.id || "")
      .trim()
      .slice(0, 64);
    const text = String(row?.text ?? row?.story ?? "").trim();
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, text });
  }
  if (out.length) return out;

  const story = String(item?.story || "").trim();
  if (story) return [{ id: "default", text: story }];
  return [];
}

/**
 * Experiment key used for sticky bucketing + analytics grouping.
 * @param {object | null | undefined} item
 */
export function anecdoteExperimentKey(item) {
  const explicit = String(item?.anecdoteExperiment || "").trim();
  if (explicit) return explicit.slice(0, 80);
  const id = String(item?.id || "").trim();
  return (id || "unknown").slice(0, 80);
}

/**
 * Pick a sticky variant for this player/event.
 * Prefers `stickyVariantId` when it still exists in the pool (play-state resume).
 *
 * @param {object | null | undefined} item
 * @param {{
 *   playerId?: string,
 *   stickyVariantId?: string | null,
 * }} [opts]
 * @returns {{
 *   variantId: string | null,
 *   text: string,
 *   experiment: string,
 *   variants: AnecdoteVariant[],
 * }}
 */
export function assignAnecdoteVariant(item, opts = {}) {
  const variants = listAnecdoteVariants(item);
  const experiment = anecdoteExperimentKey(item);
  if (!variants.length) {
    return { variantId: null, text: "", experiment, variants };
  }

  const sticky = String(opts.stickyVariantId || "").trim();
  if (sticky) {
    const hit = variants.find((v) => v.id === sticky);
    if (hit) {
      return {
        variantId: hit.id,
        text: hit.text,
        experiment,
        variants,
      };
    }
  }

  const playerId = String(opts.playerId || "anon");
  const seed = hashString(`${playerId}|${experiment}|anecdote-ab`);
  const idx = seed % variants.length;
  const picked = variants[idx];
  return {
    variantId: picked.id,
    text: picked.text,
    experiment,
    variants,
  };
}

/**
 * Resolve display text for results / reveal from a stored guess assignment.
 * @param {object | null | undefined} item
 * @param {{ anecdoteVariantId?: string | null, playerId?: string } | null | undefined} guess
 */
export function resolveAnecdoteForGuess(item, guess) {
  return assignAnecdoteVariant(item, {
    playerId: guess?.playerId,
    stickyVariantId: guess?.anecdoteVariantId,
  });
}
