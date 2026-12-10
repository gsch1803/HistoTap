/**
 * Era-based page theming — sets data-era on <html> for CSS variables.
 * Exact hits add data-exact for a green backdrop tint without changing ink.
 */

/**
 * @param {string | null | undefined} era
 * @param {{ exact?: boolean }} [opts]
 */
export function applyEraTheme(era, opts = {}) {
  const root = document.documentElement;
  if (era) root.dataset.era = era;
  else delete root.dataset.era;

  if (opts.exact) root.dataset.exact = "1";
  else delete root.dataset.exact;
}
