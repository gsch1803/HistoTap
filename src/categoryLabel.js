/**
 * Map playable event type / queue theme to one short category label.
 * Queue themes are often slash-lists ("Natural history / disasters / …");
 * the round header should show only the primary/general category.
 */

export const TYPE_LABELS = Object.freeze({
  war: "War",
  religion: "Religion",
  politics: "Politics",
  science_tech: "Science & tech",
  natural_history: "Natural history",
  culture: "Culture",
  exploration: "Exploration",
  disaster: "Disaster",
  economy: "Economy",
});

/** First-token aliases from queue theme phrasing → TYPES key. */
const THEME_ALIASES = Object.freeze({
  war: "war",
  wars: "war",
  religion: "religion",
  politics: "politics",
  science: "science_tech",
  medicine: "science_tech",
  tech: "science_tech",
  technology: "science_tech",
  materials: "science_tech",
  energy: "science_tech",
  "natural history": "natural_history",
  natural_history: "natural_history",
  nature: "natural_history",
  disasters: "disaster",
  disaster: "disaster",
  extinctions: "natural_history",
  extinction: "natural_history",
  culture: "culture",
  exploration: "exploration",
  exchange: "exploration",
  trade: "economy",
  economy: "economy",
  economic: "economy",
  infrastructure: "economy",
  "everyday firsts": "culture",
  everyday: "culture",
  ancient: "culture",
  "deep-time": "natural_history",
  deeptime: "natural_history",
  "deep time": "natural_history",
  prehistory: "natural_history",
  human: "culture",
  foundations: "culture",
  law: "politics",
  philosophy: "religion",
  power: "war",
  borders: "war",
});

/**
 * First slash/comma segment of a free-text theme, trimmed.
 * @param {string} raw
 * @returns {string}
 */
export function primaryThemeSegment(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const cut = s.split(/[/|,]/)[0] || s;
  return cut.trim();
}

/**
 * Normalize a type key or theme string to a TYPES key when possible.
 * @param {unknown} raw
 * @returns {string} TYPES key, or empty when unknown
 */
export function primaryTypeKey(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (Object.prototype.hasOwnProperty.call(TYPE_LABELS, s)) return s;

  const segment = primaryThemeSegment(s);
  const snake = segment
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  if (Object.prototype.hasOwnProperty.call(TYPE_LABELS, snake)) return snake;

  const lower = segment.toLowerCase().replace(/\s+/g, " ").trim();
  if (THEME_ALIASES[lower]) return THEME_ALIASES[lower];

  const firstWord = lower.split(/[\s/-]+/)[0] || "";
  if (THEME_ALIASES[firstWord]) return THEME_ALIASES[firstWord];

  return "";
}

/**
 * Display label for the round header — one general category only.
 * @param {unknown} raw  item.type or queue theme
 * @returns {string}
 */
export function primaryCategoryLabel(raw) {
  const key = primaryTypeKey(raw);
  if (key && TYPE_LABELS[key]) return TYPE_LABELS[key];
  const segment = primaryThemeSegment(raw);
  if (!segment) return "";
  // Title-case a short leftover segment; never dump a multi-theme list.
  if (/[/|,]/.test(String(raw || ""))) {
    return segment.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return segment;
}
