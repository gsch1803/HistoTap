/**
 * HistoTap configuration — swap GAME_URL at deploy time.
 */

export const GAME_NAME = "HistoTap";

/** Production URL (Cloudflare Workers). */
export const GAME_URL = "https://histotap.gschueller10.workers.dev";

/** Local calendar date of puzzle #0 (YYYY-MM-DD components). */
export const EPOCH_DATE = Object.freeze({ year: 2026, month: 12, day: 10 });

/** Reserved play-state id for the first-play tutorial (not a daily puzzle). */
export const TUTORIAL_PUZZLE_ID = -1;

export const SCORE_VERSION = 4;

/**
 * Absolute-error scoring scales (years).
 * Monotone cubic Hermite (PCHIP) through:
 *   (0, 100) → (linearEnd, linearScore) → optional (midEnd, midScore)
 *   → (logEnd, logScore), then exponential asymptotic → 0 afterward.
 *
 * modern defaults — 10y→90, 100y→70, 1000y→10
 * Deeper scales are provisional for later tuning.
 */
/** Defaults for modern calendar scoring (also seed for live tune UI). */
export const MODERN_SCORE_DEFAULTS = Object.freeze({
  linearEnd: 10,
  linearScore: 90,
  midEnd: 100,
  midScore: 70,
  logEnd: 1_000,
  logScore: 10,
});

/**
 * Live-tunable modern score curve (mutated by the temporary tune UI).
 * scoreGuess reads this for modern-era prompts.
 */
export const modernScoreTune = { ...MODERN_SCORE_DEFAULTS };

export const SCORE_SCALES = Object.freeze({
  modern: MODERN_SCORE_DEFAULTS,
  mid: Object.freeze({
    linearEnd: 100,
    linearScore: 90,
    midEnd: 1_000,
    midScore: 70,
    logEnd: 10_000,
    logScore: 10,
  }),
  deep_kya: Object.freeze({
    linearEnd: 1_000,
    linearScore: 90,
    midEnd: 10_000,
    midScore: 70,
    logEnd: 50_000,
    logScore: 10,
  }),
  deep_mya: Object.freeze({
    linearEnd: 1_000_000,
    linearScore: 99,
    midEnd: 10_000_000,
    midScore: 70,
    logEnd: 100_000_000,
    logScore: 10,
  }),
});

/** Switch timeline labels from CE/BC to "N years ago" at this age. */
export const YA_DISPLAY_MIN = 20_000;

/**
 * Near-modern calendar labels omit "CE" at/after this year.
 * (Display-only; left-edge clamping uses TIMELINE_LEFT_MIN_YEAR.)
 */
export const MODERN_RANGE_START_YEAR = 1900;

/**
 * Most recent calendar year the timeline left end may open at.
 * If the sampled left edge would be newer than this, snap to this year.
 */
export const TIMELINE_LEFT_MIN_YEAR = 1800;

/**
 * Allowed X-axis / left-edge step sizes (years).
 * Pick nearest to (timelineLength / 5).
 */
export const AXIS_SCALE_STEPS = Object.freeze([
  10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000,
  200_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 20_000_000,
  50_000_000, 100_000_000, 200_000_000, 500_000_000,
  1_000_000_000, 2_000_000_000, 5_000_000_000, 10_000_000_000,
]);

/** Nearest AXIS_SCALE_STEPS value to raw (e.g. timelineLength / 5). */
export function nearestAxisScaleStep(raw) {
  const x = Math.max(1, raw);
  let best = AXIS_SCALE_STEPS[0];
  for (const s of AXIS_SCALE_STEPS) {
    if (Math.abs(s - x) < Math.abs(best - x)) best = s;
  }
  return best;
}

/** Range buffer factor f drawn log-uniformly in [RANGE_F_MIN, RANGE_F_MAX]. */
export const RANGE_F_MIN = 0.75;
export const RANGE_F_MAX = 4.0;

/**
 * Slider step cutoffs by span (leftYearsAgo).
 * Equivalently: step = 10^(floor(log10(span)) - STEP_EXPONENT_OFFSET) when span >= STEP_YEAR_CUTOFF, else 1.
 */
export const STEP_YEAR_CUTOFF = 10_000;
export const STEP_EXPONENT_OFFSET = 2;

/** Share tile thresholds (score → emoji). */
export const TILE_GREEN = 80;
export const TILE_YELLOW = 50;
export const TILE_ORANGE = 25;

/** Display-format boundaries (years ago). */
export const DISPLAY_CALENDAR_MAX = 10_000;
export const DISPLAY_THOUSAND_MAX = 1_000_000;
export const DISPLAY_MILLION_MAX = 1_000_000_000;

/** Fine-track zoom: ±FINE_TRACK_FRACTION of span, at least ±FINE_TRACK_MIN_STEPS steps. */
export const FINE_TRACK_FRACTION = 0.03;
export const FINE_TRACK_MIN_STEPS = 10;

/** Histogram bucket size for total scores (0–1000). */
export const HISTOGRAM_BUCKET_SIZE = 50;

/** Perfect-day total: Σ (100 × difficulty multiplier) over the five-round pattern. */
export const SCORE_MAX_TOTAL = 1000;

/** localStorage key prefix (versioned). */
export const STORAGE_PREFIX = "histotap:v1:";

export const ERAS = Object.freeze([
  "prehistory",
  "ancient_early",
  "ancient_late",
  "postclassical_early",
  "recent",
]);

/**
 * Era half-open boundaries evaluated on absolute calendar position using
 * ERA_REFERENCE_YEAR as the fixed presentYear for validation.
 *
 * Convention (yearsAgo relative to ERA_REFERENCE_YEAR):
 *   prehistory:         yearsAgo > 12_000 + ERA_REFERENCE_YEAR - 1   (older than 12,000 BCE)
 *   ancient_early:      2_000 BCE exclusive upper… wait: [12,000 BCE, 2,000 BCE)
 *   ancient_late:       [2,000 BCE, 1 CE)
 *   postclassical_early:[1 CE, 1000 CE)
 *   recent:             [1000 CE, today]
 *
 * Documented precisely in dates.js / validate.mjs via eraBoundsYearsAgo().
 */
export const ERA_REFERENCE_YEAR = 2026;

/** Playable difficulties; `unrated` = draft awaiting human difficulty tagging. */
export const DIFFICULTIES = Object.freeze(["easy", "medium", "hard", "unrated"]);
export const TYPES = Object.freeze([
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
export const UNITS = Object.freeze(["CE", "BCE", "kya", "mya", "bya"]);

/** How the prompt sentence is framed (for taste learning). */
export const PHRASINGS = Object.freeze([
  "named_actor",
  "battle",
  "founding",
  "invention",
  "discovery",
  "monument",
  "catastrophe",
  "natural_origin",
  "decree_reform",
  "cultural_work",
]);

/** Geography labels used on events (taste + validation). */
export const REGIONS = Object.freeze([
  "Africa",
  "Asia",
  "Europe",
  "North America",
  "South America",
  "Oceania",
  "Global",
]);

/** Soft sampler prior: prefer prompts at least this important/popular. */
export const TASTE_IMPACT_PRIOR_MIN = 3;

/** Expected difficulty order for each day's five rounds. */
export const DIFFICULTY_PATTERN = Object.freeze([
  "easy",
  "easy",
  "medium",
  "hard",
  "hard",
]);

/**
 * Per-round score multipliers. Pattern 1+1+2+3+3 = 10 → day max 1000.
 * Shown in UI as e.g. "Medium (2×)".
 */
export const DIFFICULTY_MULTIPLIER = Object.freeze({
  easy: 1,
  medium: 2,
  hard: 3,
});

/** Emoji blacklist — obviously era/identity-specific (validator warns). */
export const EMOJI_BLACKLIST = Object.freeze([
  "🦕",
  "🦖",
  "🗿",
  "🗽",
  "🎌",
  "🇪🇬",
  "🇨🇳",
  "🇺🇸",
  "🇬🇧",
  "🇫🇷",
  "🇩🇪",
  "🇯🇵",
  "🇷🇺",
  "🇮🇳",
  "🇧🇷",
  "🇦🇺",
  "🇨🇦",
  "🇮🇹",
  "🇪🇸",
  "🇬🇷",
  "🇹🇷",
  "🇮🇷",
  "🇮🇶",
  "🇮🇱",
  "🇵🇸",
  "🇺🇦",
  "🇰🇷",
  "🇰🇵",
  "🇲🇽",
  "🇿🇦",
]);
