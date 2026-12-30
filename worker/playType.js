/**
 * Map queue theme / type strings to a single play TYPES key for game UI.
 * Mirrors src/categoryLabel.js (worker cannot depend on the client bundle).
 */

const TYPE_KEYS = Object.freeze([
  "war",
  "religion",
  "politics",
  "science_tech",
  "natural_history",
  "culture",
  "exploration",
  "disaster",
  "economy",
]);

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
 * @param {unknown} raw
 * @returns {string} TYPES key (defaults to culture)
 */
export function primaryPlayType(raw) {
  const s = String(raw || "").trim();
  if (!s) return "culture";
  if (TYPE_KEYS.includes(s)) return s;

  const segment = (s.split(/[/|,]/)[0] || s).trim();
  const snake = segment
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  if (TYPE_KEYS.includes(snake)) return snake;

  const lower = segment.toLowerCase().replace(/\s+/g, " ").trim();
  if (THEME_ALIASES[lower]) return THEME_ALIASES[lower];

  const firstWord = lower.split(/[\s/-]+/)[0] || "";
  if (THEME_ALIASES[firstWord]) return THEME_ALIASES[firstWord];

  return "culture";
}
