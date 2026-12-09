/**
 * Merge refined content overrides onto the base events pool.
 * Sources (later wins): data/overrides.json → localStorage author drafts (?author=1).
 */

/** Separate from player reset (`histotap:v1:`) so ?reset=1 won't wipe author work. */
export const AUTHOR_STORAGE_KEY = "histotap:author:v1:overrides";
export const AUTHOR_SCHEDULE_KEY = "histotap:author:v1:schedule";

/**
 * Shallow-merge override fields onto a base event (nested `image` / `answer` /
 * `source` are replaced as whole objects when provided).
 * @param {object} base
 * @param {object | null | undefined} patch
 * @returns {object}
 */
export function applyEventOverride(base, patch) {
  if (!patch || typeof patch !== "object") return { ...base };
  const next = { ...base, ...patch, id: base.id };
  if (patch.answer) next.answer = { ...base.answer, ...patch.answer };
  if (patch.source) next.source = { ...base.source, ...patch.source };
  if (patch.image) {
    next.image = { ...(base.image || {}), ...patch.image };
  }
  return next;
}

/**
 * @param {Map<string, object>} eventsById
 * @param {Record<string, object>} overridesById
 * @returns {Map<string, object>}
 */
export function mergeEventOverrides(eventsById, overridesById = {}) {
  const out = new Map();
  for (const [id, base] of eventsById) {
    out.set(id, applyEventOverride(base, overridesById[id]));
  }
  // Allow brand-new draft events that exist only in overrides
  for (const [id, patch] of Object.entries(overridesById)) {
    if (out.has(id)) continue;
    if (patch && typeof patch === "object" && patch.id) {
      out.set(id, { ...patch });
    }
  }
  return out;
}

/**
 * @param {Record<string, string[]>} schedule
 * @param {Record<string, string[]>} scheduleOverrides
 */
export function mergeSchedule(schedule, scheduleOverrides = {}) {
  return { ...schedule, ...scheduleOverrides };
}

/**
 * @returns {Record<string, object>}
 */
export function readAuthorOverrides() {
  return readJsonObject(AUTHOR_STORAGE_KEY);
}

/**
 * @param {Record<string, object>} map
 */
export function writeAuthorOverrides(map) {
  writeJson(AUTHOR_STORAGE_KEY, map || {});
}

/**
 * @returns {Record<string, string[]>}
 */
export function readAuthorSchedule() {
  return readJsonObject(AUTHOR_SCHEDULE_KEY);
}

/**
 * @param {Record<string, string[]>} map
 */
export function writeAuthorSchedule(map) {
  writeJson(AUTHOR_SCHEDULE_KEY, map || {});
}

export function clearAuthorDrafts() {
  try {
    localStorage.removeItem(AUTHOR_STORAGE_KEY);
    localStorage.removeItem(AUTHOR_SCHEDULE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Load committed overrides.json (empty object if missing).
 * @param {(url: string) => Promise<any>} fetchJson
 */
export async function loadCommittedOverrides(fetchJson) {
  try {
    const data = await fetchJson("./data/overrides.json");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

/**
 * Build the effective events map for play.
 * @param {object[]} events
 * @param {{
 *   committed?: Record<string, object>,
 *   useAuthorDrafts?: boolean
 * }} [opts]
 */
export function buildEventsById(events, opts = {}) {
  const { committed = {}, useAuthorDrafts = false } = opts;
  let map = new Map(events.map((e) => [e.id, e]));
  map = mergeEventOverrides(map, committed);
  if (useAuthorDrafts) {
    map = mergeEventOverrides(map, readAuthorOverrides());
  }
  return map;
}

function readJsonObject(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // quota / private mode
  }
}
