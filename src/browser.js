/**
 * Lightweight engine flag for mobile CSS/JS forks (Safari vs Chromium).
 * Sets <html data-browser="safari|chromium|other">.
 *
 * iOS Chrome/Firefox still use WebKit, so they get Safari tuning.
 * Android Chrome (Blink) gets Chromium tuning.
 */

/**
 * @param {string} [userAgent]
 * @returns {"safari" | "chromium" | "other"}
 */
export function detectBrowserEngine(userAgent) {
  const ua = String(
    userAgent ??
      (typeof navigator !== "undefined" ? navigator.userAgent : "") ??
      ""
  );
  // All iOS browsers are WebKit under the hood.
  if (/iPhone|iPad|iPod/i.test(ua)) return "safari";
  if (
    /Safari/i.test(ua) &&
    !/Chrome|Chromium|Edg|OPR|Android/i.test(ua)
  ) {
    return "safari";
  }
  if (/Chrome|Chromium|EdgA|Edg\//i.test(ua)) return "chromium";
  return "other";
}

/** Apply once at boot. */
export function applyBrowserDataset() {
  const engine = detectBrowserEngine();
  document.documentElement.dataset.browser = engine;
  return engine;
}
