/**
 * Stats provider interface for score distribution + guess logging.
 *
 *   POST /api/results  — body: result record (may include anecdoteVariantId,
 *                        anecdoteExperiment, anecdoteDwellMs, wikipediaClicked
 *                        for silent reveal A/B + engagement upserts)
 *   GET  /api/distribution?puzzle=N  — { buckets: number[], count: number } | null
 *
 * Production uses the same-origin HTTP provider.
 * ?mockstats=1 → fake bell curve (no network writes).
 * ?nostats=1 → no-op (local quiet mode).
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

/**
 * Bucket completed daily totals into a score histogram (0–SCORE_MAX_TOTAL).
 * Empty input → null (same contract as GET /api/distribution).
 * @param {Iterable<number>} totals
 * @returns {Distribution | null}
 */
export function buildDistributionFromTotals(totals) {
  const bucketCount = Math.ceil(SCORE_MAX_TOTAL / HISTOGRAM_BUCKET_SIZE);
  const buckets = new Array(bucketCount).fill(0);
  let count = 0;
  for (const raw of totals) {
    let total = Math.round(Number(raw) || 0);
    total = Math.max(0, Math.min(SCORE_MAX_TOTAL, total));
    const idx = Math.min(
      bucketCount - 1,
      Math.floor(total / HISTOGRAM_BUCKET_SIZE)
    );
    buckets[idx]++;
    count++;
  }
  if (!(count > 0)) return null;
  return { buckets, count };
}

/**
 * Prefer the API histogram; if it is empty, still show a one-player chart
 * from the local total so the first completer of the day sees a plot.
 * @param {{
 *   apiDistribution: Distribution | null | undefined,
 *   yourTotal: number,
 *   isRandomRun?: boolean
 * }} opts
 * @returns {Distribution | null}
 */
export function resolveResultsDistribution(opts) {
  const { apiDistribution, yourTotal, isRandomRun = false } = opts;
  if (isRandomRun) return null;
  if (
    apiDistribution &&
    Array.isArray(apiDistribution.buckets) &&
    apiDistribution.buckets.length > 0 &&
    Number(apiDistribution.count) > 0
  ) {
    return apiDistribution;
  }
  if (!Number.isFinite(yourTotal)) return null;
  return buildDistributionFromTotals([yourTotal]);
}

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
      const rng = mulberry32(hashString(`mockstats:${puzzleNumber}`));
      const count = 800 + Math.floor(rng() * 400); // ~800–1200
      // Centered ~640/1000 with sd ~160 (same relative shape as old /500 mock)
      const totals = [];
      for (let i = 0; i < count; i++) {
        const u1 = Math.max(1e-9, rng());
        const u2 = rng();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        totals.push(Math.round(640 + z * 160));
      }
      return buildDistributionFromTotals(totals);
    },
  };
}

/**
 * Same-origin Worker API provider.
 * @param {string} [baseUrl]  default "" (relative /api/…)
 * @returns {StatsProvider}
 */
export function createHttpProvider(baseUrl = "") {
  const root = String(baseUrl || "").replace(/\/$/, "");

  return {
    async submitResult(record) {
      const res = await fetch(`${root}/api/results`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(record),
        keepalive: true,
      });
      if (!res.ok) {
        throw new Error(`submitResult ${res.status}`);
      }
    },
    async getDistribution(puzzleNumber) {
      const url = `${root}/api/distribution?puzzle=${encodeURIComponent(
        String(puzzleNumber)
      )}`;
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 204) return null;
      if (!res.ok) return null;
      const data = await res.json();
      if (
        !data ||
        !Array.isArray(data.buckets) ||
        !(data.buckets.length > 0) ||
        !(Number(data.count) > 0)
      ) {
        return null;
      }
      return data;
    },
  };
}

/**
 * Pick provider from query flags.
 * @param {URLSearchParams} params
 * @returns {StatsProvider}
 */
export function selectProvider(params) {
  if (params.get("nostats") === "1") return noopProvider;
  if (params.get("mockstats") === "1") return createMockProvider();
  return createHttpProvider("");
}
