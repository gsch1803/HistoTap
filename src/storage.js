/**
 * The ONLY module that touches localStorage.
 * Versioned keys: histotap:v1:...
 */

import { STORAGE_PREFIX } from "./config.js";

const KEYS = {
  playerId: `${STORAGE_PREFIX}playerId`,
  state: (n) => `${STORAGE_PREFIX}state:${n}`,
  results: (n) => `${STORAGE_PREFIX}results:${n}`,
  hasPlayed: `${STORAGE_PREFIX}hasPlayed`,
};

/**
 * @returns {string} UUID v4-ish player id
 */
export function getPlayerId() {
  let id = readRaw(KEYS.playerId);
  if (!id) {
    id = createUuid();
    writeRaw(KEYS.playerId, id);
  }
  return id;
}

/**
 * @param {number} puzzleNumber
 * @returns {object | null}
 */
export function getState(puzzleNumber) {
  const raw = readRaw(KEYS.state(puzzleNumber));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Persist puzzle play state.
 * Shape: {
 *   puzzleNumber, currentRound (0-4 or 5 if done),
 *   guesses: [{
 *     itemId, guessYearsAgo, score,
 *     anecdoteVariantId?, anecdoteExperiment?,
 *     anecdoteDwellMs?, wikipediaClicked?
 *   } | null, ...],
 *   completed: boolean,
 *   totalScore?: number
 * }
 * @param {number} puzzleNumber
 * @param {object} state
 */
export function saveState(puzzleNumber, state) {
  writeRaw(KEYS.state(puzzleNumber), JSON.stringify(state));
}

/**
 * Save one round result record locally.
 * @param {{
 *   playerId: string,
 *   puzzleNumber: number,
 *   itemId: string,
 *   guessYearsAgo: number,
 *   score: number,
 *   scoreVersion: number,
 *   timestamp: string,
 *   anecdoteVariantId?: string | null,
 *   anecdoteExperiment?: string | null,
 *   anecdoteDwellMs?: number,
 *   wikipediaClicked?: boolean
 * }} record
 */
export function saveResult(record) {
  const key = KEYS.results(record.puzzleNumber);
  const existing = getResults(record.puzzleNumber);
  const filtered = existing.filter((r) => r.itemId !== record.itemId);
  filtered.push(record);
  writeRaw(key, JSON.stringify(filtered));
}

/**
 * @param {number} puzzleNumber
 * @returns {object[]}
 */
export function getResults(puzzleNumber) {
  const raw = readRaw(KEYS.results(puzzleNumber));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** True once the player has finished the first-play tutorial (or played before). */
export function hasPlayedBefore() {
  return readRaw(KEYS.hasPlayed) === "1";
}

/** Mark that the player has completed onboarding / played a quest. */
export function markHasPlayed() {
  writeRaw(KEYS.hasPlayed, "1");
}

/** Clear all histotap:v1: keys (used by ?reset=1). */
export function clearAll() {
  if (typeof localStorage === "undefined") return;
  const toRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) toRemove.push(k);
  }
  for (const k of toRemove) localStorage.removeItem(k);
}

function readRaw(key) {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key, value) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // quota / private mode — ignore
  }
}

function createUuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
