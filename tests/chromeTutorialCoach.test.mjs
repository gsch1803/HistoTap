/**
 * Chrome vs Safari tutorial coach: browser flag, lock hit target, prompt frame.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { detectBrowserEngine } from "../src/browser.js";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const phone = readFileSync(
  new URL("../styles.phone.css", import.meta.url),
  "utf8"
);
const coach = readFileSync(
  new URL("../src/ui/tutorialCoach.js", import.meta.url),
  "utf8"
);
const playRound = readFileSync(
  new URL("../src/ui/playRound25.js", import.meta.url),
  "utf8"
);
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

describe("browser engine detect", () => {
  it("maps Android Chrome to chromium", () => {
    assert.equal(
      detectBrowserEngine(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
      ),
      "chromium"
    );
  });

  it("maps iPhone Safari to safari", () => {
    assert.equal(
      detectBrowserEngine(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
      ),
      "safari"
    );
  });

  it("maps iOS Chrome (CriOS) to safari — WebKit under the hood", () => {
    assert.equal(
      detectBrowserEngine(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1"
      ),
      "safari"
    );
  });
});

describe("chrome tutorial lock + prompt frame", () => {
  it("boots data-browser via applyBrowserDataset", () => {
    assert.match(main, /applyBrowserDataset/);
  });

  it("keeps lock ripple host behind the Lock in button", () => {
    assert.match(styles, /\.btn-lock\s*\{[^}]*z-index:\s*25/s);
    assert.match(
      styles,
      /\.tutorial-ripple-host--fixed\s*\{[^}]*z-index:\s*4/s
    );
  });

  it("fires tryLockIn on touch pointerup as well as click", () => {
    assert.match(playRound, /pointerType === "touch"/);
    assert.match(playRound, /lockSubmitted/);
  });

  it("uses Chromium-only prompt padding and no-scale pulse", () => {
    assert.match(coach, /dataset\.browser === "chromium"/);
    assert.match(coach, /padY = isChromium \? 9 : 4/);
    assert.match(styles, /tutorial-prompt-pulse-chromium/);
    assert.match(
      styles,
      /html\[data-browser="chromium"\] \.tutorial-prompt-outline/
    );
  });

  it("drops tutorial callouts further on desktop only", () => {
    assert.match(coach, /min-width:\s*640px/);
    assert.match(coach, /bottom \+ \(desktop \? 16 : 6\)/);
    assert.match(coach, /const gap = desktop \? 4 : 6/);
  });

  it("has phone-only Safari vs Chromium tutorial tweaks", () => {
    assert.match(
      phone,
      /html\[data-browser="chromium"\] \.tutorial-prompt-outline/
    );
    assert.match(
      phone,
      /html\[data-browser="safari"\] \.tutorial-prompt-outline/
    );
  });

  it("lifts Lock in, timeline, and live year on Chromium mobile", () => {
    assert.match(
      phone,
      /html\[data-browser="chromium"\] \.btn-lock\s*\{[^}]*bottom:\s*calc\(1\.2rem/s
    );
    assert.match(
      phone,
      /html\[data-browser="chromium"\] \.slider-host\s*\{[^}]*margin-bottom:\s*3\.6rem/s
    );
    assert.match(
      phone,
      /html\[data-browser="chromium"\] \.slider-live\s*\{[^}]*margin-bottom:\s*1\.35rem/s
    );
  });
});
