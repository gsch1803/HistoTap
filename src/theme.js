/**
 * Era-based page theming — sets data-era on <html> for CSS variables.
 */

/**
 * @param {string | null | undefined} era
 */
export function applyEraTheme(era) {
  const root = document.documentElement;
  if (era) root.dataset.era = era;
  else delete root.dataset.era;
}
