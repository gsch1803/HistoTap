/**
 * Prompt-taste ratings (localStorage) + soft preference model for the sampler.
 *
 * Rating: +1 like, -1 dislike. Unrated events inherit soft weights from
 * liked/disliked facets: era, type, difficulty, region, phrasing, and
 * importance / popularity bands. Baseline also prefers higher-impact prompts.
 */

import { TASTE_IMPACT_PRIOR_MIN } from "./config.js";

export const TASTE_STORAGE_KEY = "histotap:taste:v1";

/**
 * @typedef {{
 *   ratings: Record<string, 1 | -1>,
 *   updatedAt: string | null
 * }} TasteState
 */

/**
 * @returns {TasteState}
 */
export function readTaste() {
  try {
    const raw = localStorage.getItem(TASTE_STORAGE_KEY);
    if (!raw) return emptyTaste();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return emptyTaste();
    const ratings = {};
    for (const [id, v] of Object.entries(parsed.ratings || {})) {
      if (v === 1 || v === -1) ratings[id] = v;
    }
    return { ratings, updatedAt: parsed.updatedAt || null };
  } catch {
    return emptyTaste();
  }
}

/** @returns {TasteState} */
function emptyTaste() {
  return { ratings: {}, updatedAt: null };
}

/**
 * @param {TasteState} state
 */
export function writeTaste(state) {
  try {
    localStorage.setItem(
      TASTE_STORAGE_KEY,
      JSON.stringify({
        ratings: state.ratings || {},
        updatedAt: state.updatedAt || new Date().toISOString(),
      })
    );
  } catch {
    // quota / private mode
  }
}

/**
 * @param {string} eventId
 * @param {1 | -1} rating
 */
export function rateEvent(eventId, rating) {
  const state = readTaste();
  state.ratings[eventId] = rating;
  state.updatedAt = new Date().toISOString();
  writeTaste(state);
  return state;
}

/**
 * @param {string} eventId
 */
export function clearEventRating(eventId) {
  const state = readTaste();
  delete state.ratings[eventId];
  state.updatedAt = new Date().toISOString();
  writeTaste(state);
  return state;
}

export function clearAllTaste() {
  writeTaste(emptyTaste());
  return emptyTaste();
}

/**
 * Summarize what the ratings imply about preferred facets.
 * @param {object[]} events
 * @param {TasteState} [state]
 */
export function summarizeTaste(events, state = readTaste()) {
  const byId = new Map(events.map((e) => [e.id, e]));
  /** @type {Record<string, { likes: number, dislikes: number }>} */
  const eras = {};
  /** @type {Record<string, { likes: number, dislikes: number }>} */
  const types = {};
  /** @type {Record<string, { likes: number, dislikes: number }>} */
  const difficulties = {};
  /** @type {Record<string, { likes: number, dislikes: number }>} */
  const regions = {};
  /** @type {Record<string, { likes: number, dislikes: number }>} */
  const phrasings = {};
  /** @type {Record<string, { likes: number, dislikes: number }>} */
  const importance = {};
  /** @type {Record<string, { likes: number, dislikes: number }>} */
  const popularity = {};
  let likes = 0;
  let dislikes = 0;

  for (const [id, rating] of Object.entries(state.ratings)) {
    const e = byId.get(id);
    if (!e) continue;
    if (rating === 1) likes++;
    else dislikes++;
    bump(eras, e.era, rating);
    bump(types, e.type, rating);
    bump(difficulties, e.difficulty, rating);
    bump(regions, e.region, rating);
    bump(phrasings, e.phrasing, rating);
    bump(importance, bandLabel("impact", e.importance), rating);
    bump(popularity, bandLabel("fame", e.popularity), rating);
  }

  return {
    likes,
    dislikes,
    rated: likes + dislikes,
    eras,
    types,
    difficulties,
    regions,
    phrasings,
    importance,
    popularity,
    likedIds: Object.entries(state.ratings)
      .filter(([, v]) => v === 1)
      .map(([id]) => id),
    dislikedIds: Object.entries(state.ratings)
      .filter(([, v]) => v === -1)
      .map(([id]) => id),
  };
}

/**
 * @param {"impact"|"fame"} kind
 * @param {number} [n]
 */
function bandLabel(kind, n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return `${kind}:?`;
  if (v >= 5) return `${kind}:5 iconic`;
  if (v >= 4) return `${kind}:4 major`;
  if (v >= 3) return `${kind}:3 notable`;
  if (v >= 2) return `${kind}:2 niche`;
  return `${kind}:1 trivia`;
}

/**
 * Weight for sampler: disliked ≈ excluded, liked boosted, unrated soft-boosted
 * when facets match liked patterns. Also prefers higher importance/popularity.
 * @param {object} event
 * @param {TasteState} [state]
 * @param {ReturnType<typeof summarizeTaste>} [summary]
 * @returns {number}
 */
export function tasteWeightForEvent(event, state = readTaste(), summary) {
  const rating = state.ratings[event.id];
  if (rating === -1) return 0.02;
  if (rating === 1) return 5;

  let score = impactPrior(event);

  const s = summary || summarizeTaste([event], state);
  if (s.rated >= 3) {
    score *= facetMultiplier(s.eras[event.era]);
    score *= facetMultiplier(s.types[event.type]);
    score *= facetMultiplier(s.difficulties[event.difficulty]);
    score *= facetMultiplier(s.regions[event.region]);
    score *= facetMultiplier(s.phrasings[event.phrasing]);
    score *= facetMultiplier(s.importance[bandLabel("impact", event.importance)]);
    score *= facetMultiplier(s.popularity[bandLabel("fame", event.popularity)]);
  }

  return Math.max(0.08, Math.min(3.5, score));
}

/** Prefer impactful, recognizable prompts even before any ratings. */
function impactPrior(event) {
  const imp = Number(event.importance) || 3;
  const pop = Number(event.popularity) || 3;
  const min = TASTE_IMPACT_PRIOR_MIN;
  // Below prior floor → downweight trivia; at/above → mild boost for 4–5.
  if (imp < min && pop < min) return 0.35;
  if (imp >= 5 || pop >= 5) return 1.55;
  if (imp >= 4 || pop >= 4) return 1.25;
  return 1;
}

/**
 * @param {{ likes: number, dislikes: number } | undefined} facet
 */
function facetMultiplier(facet) {
  if (!facet) return 1;
  const n = facet.likes + facet.dislikes;
  if (n < 2) return 1;
  const likeRate = facet.likes / n;
  return 0.4 + likeRate * 1.35;
}

/**
 * @param {Record<string, { likes: number, dislikes: number }>} bag
 * @param {string} key
 * @param {1 | -1} rating
 */
function bump(bag, key, rating) {
  if (!key) return;
  if (!bag[key]) bag[key] = { likes: 0, dislikes: 0 };
  if (rating === 1) bag[key].likes++;
  else bag[key].dislikes++;
}

/**
 * Payload for the prompt-writer agent (download as data/taste-ratings.json).
 * @param {object[]} events
 * @param {TasteState} [state]
 */
export function buildTasteExport(events, state = readTaste()) {
  const summary = summarizeTaste(events, state);
  const byId = new Map(events.map((e) => [e.id, e]));
  const snapshot = (ids) =>
    ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((e) => ({
        id: e.id,
        event: e.event,
        era: e.era,
        type: e.type,
        region: e.region,
        importance: e.importance,
        popularity: e.popularity,
        phrasing: e.phrasing,
        answer: e.answer,
      }));

  return {
    exportedAt: new Date().toISOString(),
    ratings: { ...state.ratings },
    summary: {
      likes: summary.likes,
      dislikes: summary.dislikes,
      rated: summary.rated,
      eras: summary.eras,
      types: summary.types,
      regions: summary.regions,
      phrasings: summary.phrasings,
      importance: summary.importance,
      popularity: summary.popularity,
    },
    liked: snapshot(summary.likedIds),
    disliked: snapshot(summary.dislikedIds),
    guidance: {
      prefer: "High importance / high popularity; significance must be clear in the prompt sentence itself.",
      avoid: "Trivia, obscure proper nouns without stakes, niche art finds unless fame ≥ 4.",
      phrasing:
        "Lead with why it matters (first, oldest, invents, ends, enables), then optional place/name detail.",
    },
  };
}
