/**
 * Today's Quest must not mix title chrome with the play header mid-load.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const main = () =>
  readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const css = () =>
  readFileSync(new URL("../styles.css", import.meta.url), "utf8");

describe("title → today's quest transition", () => {
  it("keeps is-start through onToday until enterPlayFromStart", () => {
    const src = main();
    const onToday = src.match(/onToday\(\)\s*\{[\s\S]*?\n\s*\},/);
    assert.ok(onToday, "expected onToday handler");
    assert.ok(
      !onToday[0].includes('classList.remove("is-start")'),
      "onToday must not clear is-start before puzzle data is ready"
    );
    assert.ok(
      onToday[0].includes("is-start-loading"),
      "onToday should mark loading while the title screen stays up"
    );
  });

  it("does not clear is-start at the start of beginPuzzle", () => {
    const src = main();
    const begin = src.match(
      /async function beginPuzzle\([\s\S]*?\nfunction showRound/
    );
    assert.ok(begin, "expected beginPuzzle");
    // First statements of beginPuzzle must not drop is-start (async hole).
    const head = begin[0].slice(0, 400);
    assert.ok(
      !head.includes('classList.remove("is-start")'),
      "beginPuzzle must leave is-start on during async fetch"
    );
  });

  it("clears start chrome when mounting the next screen", () => {
    const src = main();
    assert.match(src, /function enterPlayFromStart/);
    assert.ok(src.includes('classList.remove("is-start", "is-start-loading")'));
    assert.ok(
      /function showRound[\s\S]*?enterPlayFromStart\(/.test(src),
      "showRound should enter play via enterPlayFromStart"
    );
    assert.ok(
      /function showMessage[\s\S]*?enterPlayFromStart\(/.test(src),
      "showMessage should enter play via enterPlayFromStart"
    );
  });

  it("dims start CTAs while loading", () => {
    const sheet = css();
    assert.match(sheet, /body\.is-start-loading \.start-cta/);
    assert.match(sheet, /pointer-events:\s*none/);
  });
});
