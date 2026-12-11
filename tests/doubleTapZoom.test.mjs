/**
 * Guards against Safari double-tap-to-zoom on empty chrome / reveal timeline.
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

  it("blocks the second tap on touchstart and touchend (capture)", () => {
    const src = main();
    assert.ok(src.includes("shouldBlockDoubleTap"));
    assert.ok(src.includes('addEventListener(\n    "touchstart"') || src.includes('"touchstart"'));
    assert.ok(src.includes("capture: true"));
    assert.ok(src.includes("DOUBLE_TAP_MS"));
  });

  it("does not exempt the scrubber/reveal timeline (those were still zooming)", () => {
    const src = main();
    const exempt = src.match(
      /el\.closest\(\s*([\s\S]*?)\)\s*;/
    );
    assert.ok(exempt, "expected isZoomExemptControl closest() list");
    const list = exempt[1];
    assert.ok(!list.includes(".slider-main-wrap"));
    assert.ok(!list.includes(".slider-track"));
    assert.ok(list.includes("button"));
  });

  it("resets the double-tap timer after a block so scroll is not frozen", () => {
    const src = main();
    assert.ok(src.includes("zoomBlockArmed"));
    assert.ok(
      /zoomBlockArmed\s*=\s*true[\s\S]*lastTouchEndAt\s*=\s*0/.test(src),
      "blocking a 2nd tap must clear lastTouchEndAt"
    );
  });

  it("keeps the double-tap window short", () => {
    const src = main();
    const m = src.match(/DOUBLE_TAP_MS\s*=\s*(\d+)/);
    assert.ok(m);
    assert.ok(Number(m[1]) <= 300, `expected ≤300ms, got ${m[1]}`);
  });

  it("uses touch-action: manipulation on reveal timeline (not pan-y alone)", () => {
    const sheet = css();
    assert.match(
      sheet,
      /\.reveal-zoom__slider\.slider-main-wrap\s*\{[^}]*touch-action:\s*manipulation/
    );
    assert.match(
      sheet,
      /\.reveal-zoom__track\.slider-track\s*\{[^}]*touch-action:\s*manipulation/
    );
    assert.ok(
      !/\.reveal-zoom__track\.slider-track\s*\{[^}]*touch-action:\s*pan-y/.test(
        sheet
      )
    );
  });
});
