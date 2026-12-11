/**
 * Guards against Safari double-tap-to-zoom on empty chrome.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("Safari double-tap zoom prevention", () => {
  it("blocks the second tap on touchstart and touchend (capture)", () => {
    const main = readFileSync(join(root, "src/main.js"), "utf-8");
    assert.ok(main.includes("blockDoubleTapZoom"));
    assert.ok(main.includes('addEventListener("touchstart"'));
    assert.ok(main.includes("capture: true"));
    assert.ok(main.includes("DOUBLE_TAP_MS"));
  });

  it("exempts scrubber and buttons from the zoom block", () => {
    const main = readFileSync(join(root, "src/main.js"), "utf-8");
    assert.ok(main.includes("isZoomExemptControl"));
    assert.ok(main.includes(".slider-main-wrap"));
    assert.ok(main.includes("button"));
  });

  it("sets touch-action: manipulation on empty chrome surfaces", () => {
    const css = readFileSync(join(root, "styles.css"), "utf-8");
    assert.match(css, /\.site-header[\s\S]*touch-action:\s*manipulation/);
    assert.match(css, /\.round-event[\s\S]*touch-action:\s*manipulation/);
    assert.match(css, /touch-action:\s*manipulation/);
  });
});
