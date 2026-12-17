/**
 * Score distribution histogram with "you" marker + percentile.
 */

import { HISTOGRAM_BUCKET_SIZE, SCORE_MAX_TOTAL } from "../config.js";

/**
 * English ordinal for a whole number (1 → "1st", 11 → "11th", 23 → "23rd").
 * @param {number} n
 * @returns {string}
 */
export function formatOrdinal(n) {
  const value = Math.trunc(Number(n));
  if (!Number.isFinite(value)) return String(n);

  const abs = Math.abs(value) % 100;
  const teens = abs >= 11 && abs <= 13;
  const ones = abs % 10;
  let suffix = "th";
  if (!teens) {
    if (ones === 1) suffix = "st";
    else if (ones === 2) suffix = "nd";
    else if (ones === 3) suffix = "rd";
  }
  return `${value}${suffix}`;
}

/**
 * @param {HTMLElement} root
 * @param {{
 *   distribution: { buckets: number[], count: number } | null,
 *   yourTotal: number
 * }} opts
 */
export function renderHistogram(root, opts) {
  const { distribution, yourTotal } = opts;
  root.innerHTML = "";
  root.classList.add("histogram");

  if (
    !distribution ||
    !distribution.buckets?.length ||
    !(Number(distribution.count) > 0)
  ) {
    const note = document.createElement("p");
    note.className = "histogram-note";
    note.textContent = "Global stats coming soon";
    root.append(note);
    return { destroy() { root.innerHTML = ""; } };
  }

  const { buckets, count } = distribution;
  // Floor at 1 so a lone filled bucket (n=1) still reaches full chart height.
  const max = Math.max(...buckets, 1);
  const yourBucket = Math.min(
    buckets.length - 1,
    Math.floor(yourTotal / HISTOGRAM_BUCKET_SIZE)
  );

  // Percentile: share of scores strictly below yours + half of your bucket
  let below = 0;
  for (let i = 0; i < yourBucket; i++) below += buckets[i];
  const percentile = Math.round(
    ((below + buckets[yourBucket] * 0.5) / count) * 100
  );
  const percentileLabel = formatOrdinal(percentile);

  const title = document.createElement("h2");
  title.className = "histogram-title";
  title.textContent = "Score distribution";

  const sub = document.createElement("p");
  sub.className = "histogram-sub";
  // Percentile is noisy with one sample — call out the lone score instead.
  sub.textContent =
    count === 1
      ? `You · ${yourTotal}/${SCORE_MAX_TOTAL} · First score today · n=1`
      : `You · ${yourTotal}/${SCORE_MAX_TOTAL} · ~${percentileLabel} percentile · n=${count.toLocaleString("en-US")}`;

  const chart = document.createElement("div");
  chart.className = "histogram-chart";
  chart.setAttribute("role", "img");
  chart.setAttribute(
    "aria-label",
    count === 1
      ? `Score distribution histogram, you scored ${yourTotal} out of ${SCORE_MAX_TOTAL}, first score today`
      : `Score distribution histogram, you scored ${yourTotal} out of ${SCORE_MAX_TOTAL}, about the ${percentileLabel} percentile`
  );

  buckets.forEach((n, i) => {
    const col = document.createElement("div");
    col.className = "histogram-bar-wrap" + (i === yourBucket ? " is-you" : "");
    const bar = document.createElement("div");
    bar.className = "histogram-bar";
    bar.style.height = `${(n / max) * 100}%`;
    // Empty buckets stay flat so a single filled bar reads clearly (n=1).
    if (n === 0) bar.style.minHeight = "0";
    bar.title = `${i * HISTOGRAM_BUCKET_SIZE}–${i * HISTOGRAM_BUCKET_SIZE + HISTOGRAM_BUCKET_SIZE - 1}: ${n}`;
    col.append(bar);
    if (i === yourBucket) {
      const marker = document.createElement("span");
      marker.className = "histogram-you";
      marker.textContent = "▼";
      marker.setAttribute("aria-label", "You");
      col.prepend(marker);
    }
    chart.append(col);
  });

  const axis = document.createElement("div");
  axis.className = "histogram-axis";
  axis.innerHTML = `<span>0</span><span>${SCORE_MAX_TOTAL / 2}</span><span>${SCORE_MAX_TOTAL}</span>`;

  root.append(title, sub, chart, axis);
  return {
    destroy() {
      root.innerHTML = "";
    },
  };
}
