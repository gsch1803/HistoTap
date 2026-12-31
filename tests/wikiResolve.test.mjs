import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isDecorativeFile,
  subjectQueries,
  toCandidate,
  rankSearchPages,
} from "../worker/wikiResolve.js";
import {
  normalizeWiki,
  applyWikiToPlayableEvent,
  mergeWikiIntoPayload,
} from "../worker/wikiMedia.js";
import { bankRowToPlayableEvent } from "../worker/committedSchedule.js";

describe("wikiResolve helpers", () => {
  it("builds subject queries from event titles", () => {
    const q = subjectQueries("When did the Battle of Hastings happen?");
    assert.ok(q.exact.some((t) => /Battle of Hastings/i.test(t)));
    assert.ok(q.search.length >= 1);
  });

  it("skips decorative files", () => {
    assert.equal(isDecorativeFile("File:Flag of France.svg"), true);
    assert.equal(isDecorativeFile("File:Location map United Kingdom.svg"), true);
    assert.equal(isDecorativeFile("File:Icon edit.png"), true);
    assert.equal(
      isDecorativeFile("File:Battle of Hastings 1066.jpg"),
      false
    );
  });

  it("rejects tiny / non-free / svg candidates", () => {
    assert.equal(
      toCandidate({
        title: "File:Tiny.png",
        imageinfo: [
          {
            mime: "image/png",
            width: 40,
            height: 40,
            url: "https://example.com/t.png",
            extmetadata: {},
          },
        ],
      }),
      null
    );
    assert.equal(
      toCandidate({
        title: "File:FairUse.jpg",
        imageinfo: [
          {
            mime: "image/jpeg",
            width: 800,
            height: 600,
            thumburl: "https://example.com/f.jpg",
            url: "https://example.com/f.jpg",
            extmetadata: { NonFree: { value: "true" } },
          },
        ],
      }),
      null
    );
    const ok = toCandidate({
      title: "File:Battle.jpg",
      imageinfo: [
        {
          mime: "image/jpeg",
          width: 1200,
          height: 800,
          thumburl: "https://upload.wikimedia.org/battle.jpg",
          url: "https://upload.wikimedia.org/battle-full.jpg",
          descriptionurl: "https://commons.wikimedia.org/wiki/File:Battle.jpg",
          extmetadata: {
            LicenseShortName: { value: "CC BY-SA 4.0" },
            Artist: { value: "Painter" },
          },
        },
      ],
    });
    assert.ok(ok);
    assert.equal(ok.license, "CC BY-SA 4.0");
    assert.match(ok.src, /battle\.jpg/);
  });

  it("ranks search pages by title overlap", () => {
    const ranked = rankSearchPages(
      [
        { title: "Unrelated page", ns: 0, index: 1, pageprops: {} },
        { title: "Battle of Hastings", ns: 0, index: 2, pageprops: {} },
      ],
      "Battle of Hastings",
      "When was the Battle of Hastings?"
    );
    assert.equal(ranked[0], "Battle of Hastings");
  });
});

describe("wikiMedia payload helpers", () => {
  it("normalizes wiki and applies to playable events", () => {
    const wiki = normalizeWiki({
      articleTitle: "Battle of Hastings",
      articleUrl: "https://en.wikipedia.org/wiki/Battle_of_Hastings",
      selectedIndex: 1,
      images: [
        { src: "https://example.com/a.jpg", license: "PD" },
        { src: "https://example.com/b.jpg", license: "CC BY", caption: "Bayeux" },
      ],
      status: "ok",
    });
    assert.equal(wiki.selectedIndex, 1);
    const event = applyWikiToPlayableEvent(
      { title: "Hastings", event: "prompt", source: { title: "x", url: "" }, image: { src: "", alt: "" } },
      wiki
    );
    assert.equal(event.image.src, "https://example.com/b.jpg");
    assert.match(event.source.url, /Battle_of_Hastings/);
    assert.match(event.image.credit, /CC BY/);
  });

  it("merges wiki into existing payload without dropping fields", () => {
    const payload = mergeWikiIntoPayload(
      { modern_significance: "x", card: { era: "ancient" } },
      {
        articleTitle: "Actium",
        articleUrl: "https://en.wikipedia.org/wiki/Battle_of_Actium",
        images: [{ src: "https://example.com/a.jpg" }],
        selectedIndex: 0,
        status: "ok",
      }
    );
    assert.equal(payload.modern_significance, "x");
    assert.equal(payload.card.era, "ancient");
    assert.equal(payload.wiki.articleTitle, "Actium");
  });
});

describe("bankRowToPlayableEvent wiki", () => {
  it("fills source.url and image.src from payload.wiki", () => {
    const playable = bankRowToPlayableEvent(
      {
        event_id: "hastings-1",
        title: "Battle of Hastings",
        prompt: "When was the Battle of Hastings?",
        anecdote_text: "Norman conquest.",
        date_label: "1066",
        era: "more_recent",
        difficulty: "easy",
        theme: "Wars / battles",
        payload_json: JSON.stringify({
          wiki: {
            articleTitle: "Battle of Hastings",
            articleUrl: "https://en.wikipedia.org/wiki/Battle_of_Hastings",
            selectedIndex: 0,
            status: "ok",
            images: [
              {
                src: "https://upload.wikimedia.org/hastings.jpg",
                license: "Public domain",
                caption: "Bayeux Tapestry",
              },
            ],
          },
        }),
      },
      "easy"
    );
    assert.ok(playable);
    assert.equal(
      playable.source.url,
      "https://en.wikipedia.org/wiki/Battle_of_Hastings"
    );
    assert.equal(playable.image.src, "https://upload.wikimedia.org/hastings.jpg");
    assert.match(playable.image.alt, /Bayeux/);
  });
});
