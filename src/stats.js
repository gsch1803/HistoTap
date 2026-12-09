/**
 * Stats provider interface for score distribution.
 *
 * Future backend contract (documented in README):
 *   POST /api/results  — body: result record
 *   GET  /api/distribution?puzzle=N  — { buckets: number[], count: number }
 *
 * Default provider is a no-op returning null (UI hides the chart).
 * ?mockstats=1 uses a fake bell-shaped distribution.
 */

import { HISTOGRAM_BUCKET_SIZE, SCORE_MAX_TOTAL } from "./config.js";
import { hashString, mulberry32 } from "./range.js";

/**
 * @typedef {{ buckets: number[], count: number }} Distribution
 */

/**
 * @typedef {{
 *   submitResult: (record: object) => void | Promise<void>,
 *   getDistribution: (puzzleNumber: number) => Distribution | null | Promise<Distribution | null>
 * }} StatsProvider
 */

/** No-op provider — chart hidden with "Global stats coming soon". */
export const noopProvider = Object.freeze({
  submitResult() {},
  getDistribution() {
    return null;
  },
});

/**
 * Fake provider: plausible bell-shaped totals (0–1000).
 * Deterministic per puzzleNumber.
 * @returns {StatsProvider}
 */
export function createMockProvider() {
  return {
    submitResult() {},
    getDistribution(puzzleNumber) {
      const bucketCount = Math.ceil(SCORE_MAX_TOTAL / HISTOGRAM_BUCKET_SIZE);
      const buckets = new Array(bucketCount).fill(0);
      const rng = mulberry32(hashString(`mockstats:${puzzleNumber}`));
      const count = 800 + Math.floor(rng() * 400); // ~800–1200
      // Centered ~640/1000 with sd ~160 (same relative shape as old /500 mock)
      for (let i = 0; i < count; i++) {
        const u1 = Math.max(1e-9, rng());
        const u2 = rng();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        let total = Math.round(640 + z * 160);
        total = Math.max(0, Math.min(SCORE_MAX_TOTAL, total));
        const idx = Math.min(
          bucketCount - 1,
          Math.floor(total / HISTOGRAM_BUCKET_SIZE)
        );
        buckets[idx]++;
      }
      return { buckets, count };
    },
  };
}

/**
 * Pick provider from query flags.
 * @param {URLSearchParams} params
 * @returns {StatsProvider}
 */
export function selectProvider(params) {
  if (params.get("mockstats") === "1") return createMockProvider();
  return noopProvider;
}
