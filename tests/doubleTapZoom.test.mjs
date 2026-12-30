/**
 * Guards against Safari double-tap-to-zoom / pinch-zoom on game chrome.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("Safari double-tap zoom prevention", () => {
  const main = () => readFileSync(join(root, "src/main.js"), "utf-8");
  const css = () => readFileSync(join(root, "styles.css"), "utf-8");
  const plates = () =>
    readFileSync(join(root, "src/climatePlates5.js"), "utf-8");
  const html = () => readFileSync(join(root, "index.html"), "utf-8");

  it("blocks the second tap on touchstart and touchend (capture)", () => {
    const src = main();
    assert.ok(src.includes("withinDoubleTapWindow") || src.includes("shouldBlockDoubleTap"));
    assert.ok(src.includes('"touchstart"'));
    assert.ok(src.includes("capture: true"));
    assert.ok(src.includes("DOUBLE_TAP_MS"));
  });

  it("blocks multi-touch on touchstart and touchmove in capture phase", () => {
    const src = main();
    assert.ok(
      /touches\.length\s*>\s*1[\s\S]*preventDefault/.test(src),
      "expected multi-touch preventDefault"
    );
    assert.ok(
      /addEventListener\(\s*"touchmove"[\s\S]*capture:\s*true/.test(src) ||
        /captureOpt[\s\S]*touchmove/.test(src),
      "touchmove must use capture"
    );
    assert.ok(src.includes("gesturestart"));
    assert.ok(src.includes("gesturechange"));
    assert.ok(src.includes("gestureend"));
    assert.ok(
      /gesturestart[\s\S]*capture/.test(src) || src.includes("captureOpt"),
      "gesture handlers must use capture"
    );
  });

  it("does not exempt brand / buttons / role=link (those still zoomed)", () => {
    const src = main();
    const fn = src.match(
      /function isZoomExemptControl\([\s\S]*?\n  \}/
    );
    assert.ok(fn, "expected isZoomExemptControl");
    const body = fn[0];
    assert.ok(!body.includes(".slider-main-wrap"));
    assert.ok(!body.includes(".slider-track"));
    assert.ok(!body.includes(".btn"));
    assert.ok(!/\bbutton\b/.test(body));
    assert.ok(!body.includes("[role='link']"));
    assert.ok(!body.includes("[role='button']"));
    assert.ok(body.includes("input") && body.includes("textarea"));
  });

  it("resets the double-tap timer after a block so scroll is not frozen", () => {
    const src = main();
    assert.ok(src.includes("zoomBlockArmed"));
    assert.ok(
      /zoomBlockArmed\s*=\s*true[\s\S]*lastTapAt\s*=\s*0/.test(src) ||
        /zoomBlockArmed\s*=\s*true[\s\S]*lastTouchEndAt\s*=\s*0/.test(src),
      "blocking a 2nd tap must clear the tap timer"
    );
  });

  it("widens the double-tap window to cover iOS Safari (~450ms+)", () => {
    const src = main();
    const m = src.match(/DOUBLE_TAP_MS\s*=\s*(\d+)/);
    assert.ok(m);
    assert.ok(
      Number(m[1]) >= 450 && Number(m[1]) <= 500,
      `expected 450–500ms, got ${m[1]}`
    );
  });

  it("only arms the double-tap guard after a stationary short tap", () => {
    const src = main();
    assert.ok(src.includes("touchMoved") || src.includes("TAP_MOVE_MAX_PX"));
    assert.ok(src.includes("isScrollableSurface") || src.includes("pendingDoubleTap"));
  });

  it("recovers when visualViewport.scale drifts above 1", () => {
    const src = main();
    assert.ok(src.includes("visualViewport"));
    assert.ok(/scale\s*(?:<=|>)\s*1\.01/.test(src));
    assert.ok(src.includes("resetViewportScale") || src.includes("scheduleViewportReset"));
    assert.ok(src.includes("scrollTo"));
  });

  it("uses touch-action: none on non-scrolling surfaces (not manipulation)", () => {
    const sheet = css();
    assert.match(sheet, /html,\s*body\s*\{[^}]*touch-action:\s*none/);
    assert.match(
      sheet,
      /\.screen-round\s*\{[^}]*touch-action:\s*none/
    );
    assert.ok(
      !/touch-action:\s*manipulation/.test(sheet),
      "manipulation still allows pinch-zoom by spec"
    );
  });

  it("uses touch-action: pan-y on scrollable reveal/results surfaces", () => {
    const sheet = css();
    assert.match(
      sheet,
      /\.screen-reveal,[\s\S]*?\.screen-results,[\s\S]*?\{[^}]*touch-action:\s*pan-y/
    );
  });

  it("keeps play scrubber on touch-action: none", () => {
    const sheet = css();
    assert.match(
      sheet,
      /\.slider-main-wrap\s*\{[^}]*touch-action:\s*none/
    );
    assert.match(
      sheet,
      /\.slider-track\s*\{[^}]*touch-action:\s*none/
    );
  });

  it("allows vertical pan on the display-only reveal timeline", () => {
    const sheet = css();
    assert.match(
      sheet,
      /\.reveal-zoom__slider\.slider-main-wrap\s*\{[^}]*touch-action:\s*pan-y/
    );
    assert.match(
      sheet,
      /\.reveal-zoom__track\.slider-track\s*\{[^}]*touch-action:\s*pan-y/
    );
    assert.ok(
      !/\.reveal-zoom__slider\.slider-main-wrap\s*\{[^}]*touch-action:\s*none/.test(
        sheet
      ),
      "reveal slider must not use touch-action: none (blocks page scroll)"
    );
    assert.ok(
      !/\.reveal-zoom__track\.slider-track\s*\{[^}]*touch-action:\s*none/.test(
        sheet
      ),
      "reveal track must not use touch-action: none (blocks page scroll)"
    );
  });

  it("excludes reveal timeline from play scrubber surface detection", () => {
    const src = main();
    const fn = src.match(/function isScrubberSurface\([\s\S]*?\n  \}/);
    assert.ok(fn, "expected isScrubberSurface");
    assert.ok(
      fn[0].includes(".reveal-zoom") || fn[0].includes(".screen-reveal"),
      "scrubber detection must skip reveal (display-only) timeline"
    );
  });

  it("lockViewportScroll sets body touch-action to none", () => {
    const src = plates();
    assert.ok(src.includes('touchAction = "none"'));
    assert.ok(!src.includes('touchAction = "manipulation"'));
  });

  it("cache-busts styles and main entry in index.html", () => {
    const page = html();
    assert.match(page, /styles\.css\?v=\w+/);
    assert.match(page, /styles\.phone\.css\?v=\w+/);
    assert.match(page, /src\/main\.js\?v=\w+/);
  });
});
