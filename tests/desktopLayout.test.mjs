/**
 * Desktop play layout must not leak into the phone stylesheet.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const phone = readFileSync(new URL("../styles.phone.css", import.meta.url), "utf8");
const scrubber = readFileSync(
  new URL("../src/ui/scrubber27.js", import.meta.url),
  "utf8"
);

function playDesktopBlock() {
  const parts = styles.split("@media (min-width: 640px)");
  return parts[parts.length - 1] || "";
}

describe("desktop play layout", () => {
  it("gates desktop timeline/header tweaks behind min-width 640px", () => {
    assert.match(styles, /@media \(min-width:\s*640px\)/);
    const desktop = playDesktopBlock();
    assert.match(desktop, /body:not\(\.is-start\) \.site-header/);
    assert.match(desktop, /position:\s*fixed/);
    assert.match(desktop, /\.slider-track/);
    assert.match(desktop, /height:\s*clamp\(4\.85rem/);
    assert.match(desktop, /\.slider-ticks/);
    assert.match(desktop, /font-size:\s*clamp\(1\.75rem/);
    assert.match(desktop, /\.slider-live/);
    assert.match(desktop, /max-width:\s*min\(78rem/);
  });

  it("does not change Lock in inside the desktop block", () => {
    assert.ok(!/\.btn-lock/.test(playDesktopBlock()));
  });

  it("keeps phone stylesheet at max-width 639px without desktop track height", () => {
    assert.match(phone, /@media \(max-width:\s*639px\)/);
    assert.ok(!/clamp\(4\.35rem, 9\.2vh, 5\.6rem\)/.test(phone));
  });

  it("passes live tick font into axis collision planning", () => {
    assert.match(scrubber, /axisLabelFont/);
    assert.match(scrubber, /padPx/);
    assert.match(scrubber, /font,/);
  });

  it("centers desktop prompts and grows the scrubber knob", () => {
    const desktop = playDesktopBlock();
    assert.match(desktop, /\.screen-round \.round-event/);
    assert.match(desktop, /text-align:\s*center/);
    assert.match(desktop, /\.slider-handle\s*\{[^}]*width:\s*4\.05rem/s);
    assert.match(desktop, /\.reveal-zoom__track\.slider-track/);
    assert.match(desktop, /font-size:\s*clamp\(4\.4rem/);
    assert.match(desktop, /\.slider-ticks[^{]*\{[^}]*font-size:\s*clamp\(1\.75rem/s);
  });

  it("keeps desktop year below the prompt and lifts prompt/round meta", () => {
    const desktop = playDesktopBlock();
    // Year must not use a negative top margin that lifts digits into the prompt.
    assert.match(
      desktop,
      /\.slider-live\s*\{[^}]*margin:\s*0 0 0\.95rem/s
    );
    assert.match(
      desktop,
      /#app:has\(\.screen-round\)[\s\S]*?padding-top:\s*clamp\(4\.55rem/
    );
    assert.match(
      desktop,
      /\.screen-round \.round-label[\s\S]*?margin-top:\s*0/
    );
    assert.match(
      desktop,
      /\.screen-round \.round-event[\s\S]*?margin-top:\s*-0\.7rem/
    );
    // Phone stylesheet must stay free of these desktop play spacings.
    assert.ok(!/\.slider-live\s*\{[^}]*margin:\s*0 0 0\.95rem/s.test(phone));
  });

  it("clamps play edge labels against #app as well as the viewport", () => {
    assert.match(scrubber, /getElementById\("app"\)/);
    assert.match(scrubber, /leftBound/);
    assert.match(scrubber, /rightBound/);
  });

  it("asks for denser labeled ticks on wide desktop", () => {
    assert.match(scrubber, /maxLabelCount:\s*10/);
    assert.match(scrubber, /targetDivisor:\s*9/);
  });

  it("scales reveal and results type on desktop and clears the brand", () => {
    const desktop = playDesktopBlock();
    assert.match(desktop, /\.screen-reveal \.reveal-event/);
    assert.match(desktop, /font-size:\s*clamp\(2\.55rem/);
    assert.match(desktop, /\.screen-reveal \.reveal-story/);
    assert.match(desktop, /#app:has\(\.screen-results\)/);
    assert.match(desktop, /padding-top:\s*clamp\(7rem/);
    assert.match(desktop, /\.results-total/);
    assert.match(desktop, /font-size:\s*clamp\(4\.6rem/);
  });

  it("scales the start title page brand and CTAs on desktop only", () => {
    const desktop = playDesktopBlock();
    assert.match(desktop, /\.start-brand/);
    assert.match(desktop, /font-size:\s*clamp\(6\.4rem/);
    assert.match(desktop, /justify-content:\s*center/);
    assert.match(desktop, /\.btn\.start-cta/);
    assert.match(desktop, /font-size:\s*clamp\(2\.45rem/);
    assert.match(desktop, /\.start-random/);
    assert.match(desktop, /font-size:\s*clamp\(1\.5rem/);
    assert.ok(!/\.start-brand/.test(phone));
  });
});
