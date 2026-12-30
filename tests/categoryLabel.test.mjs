/**
 * Round-header category: one general label, never a theme slash-list.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  primaryCategoryLabel,
  primaryThemeSegment,
  primaryTypeKey,
} from "../src/categoryLabel.js";
import { primaryPlayType } from "../worker/playType.js";

describe("primaryThemeSegment", () => {
  it("takes the first slash segment", () => {
    assert.equal(
      primaryThemeSegment("Natural history / disasters / extinctions"),
      "Natural history"
    );
  });
});

describe("primaryTypeKey / primaryCategoryLabel", () => {
  it("maps known TYPES keys", () => {
    assert.equal(primaryTypeKey("natural_history"), "natural_history");
    assert.equal(primaryCategoryLabel("natural_history"), "Natural history");
  });

  it("collapses Garrett's queue theme lists to one label", () => {
    assert.equal(
      primaryTypeKey("Natural history / disasters / extinctions"),
      "natural_history"
    );
    assert.equal(
      primaryCategoryLabel("Natural history / disasters / extinctions"),
      "Natural history"
    );
    assert.equal(primaryTypeKey("Wars / power / borders"), "war");
    assert.equal(primaryCategoryLabel("Wars / power / borders"), "War");
    assert.equal(primaryTypeKey("Science / medicine"), "science_tech");
    assert.equal(primaryTypeKey("Tech / materials / energy"), "science_tech");
    assert.equal(primaryTypeKey("Religion / law / philosophy"), "religion");
    assert.equal(
      primaryTypeKey("Exploration / exchange / trade"),
      "exploration"
    );
  });

  it("never returns a comma/slash list as the display label", () => {
    const label = primaryCategoryLabel(
      "natural history, disasters, extinctions"
    );
    assert.ok(!label.includes(","));
    assert.ok(!label.includes("/"));
  });
});

describe("worker primaryPlayType", () => {
  it("matches client mapping for queue themes", () => {
    assert.equal(
      primaryPlayType("Natural history / disasters / extinctions"),
      "natural_history"
    );
    assert.equal(primaryPlayType("Wars / power / borders"), "war");
    assert.equal(primaryPlayType(""), "culture");
  });
});
