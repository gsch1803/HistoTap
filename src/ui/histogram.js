/**
 * Score distribution histogram with "you" marker + percentile.
 */

import { HISTOGRAM_BUCKET_SIZE, SCORE_MAX_TOTAL } from "../config.js";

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

  if (!distribution || !distribution.buckets?.length || !distribution.count) {
    const note = document.createElement("p");
    note.className = "histogram-note";
    note.textContent = "Global stats coming soon";
    root.append(note);
    return { destroy() { root.innerHTML = ""; } };
  }

  const { buckets, count } = distribution;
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

  const title = document.createElement("h2");
  title.className = "histogram-title";
  title.textContent = "Score distribution";

  const sub = document.createElement("p");
  sub.className = "histogram-sub";
  sub.textContent = `You \u00b7 ${yourTotal}/${SCORE_MAX_TOTAL} \u00b7 ~${percentile}th percentile \u00b7 n=${count.toLocaleString("en-US")}`;

  const chart = document.createElement("div");
  chart.className = "histogram-chart";
  chart.setAttribute("role", "img");
  chart.setAttribute(
    "aria-label",
    `Score distribution histogram, you scored ${yourTotal} out of ${SCORE_MAX_TOTAL}, about the ${percentile}th percentile`
  );

  buckets.forEach((n, i) => {
    const col = document.createElement("div");
    col.className = "histogram-bar-wrap" + (i === yourBucket ? " is-you" : "");
    const bar = document.createElement("div");
    bar.className = "histogram-bar";
    bar.style.height = `${(n / max) * 100}%`;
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
