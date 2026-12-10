/**
 * Period backdrop scrub.
 *
 * Plate list lives in data/background-plates.json (source of truth for editors).
 * A copy is inlined below so the module is synchronous and self-contained —
 * bump BOTH cacheTag values when adding art.
 *
 * One DOM stack only. ensureBackgroundArt() removes any leftover .bg-art nodes
 * first so a stale cached module can never leave a stuck city layer on top.
 */

import { drawPixelMoon } from "./moon2.js";

/**
 * Approximate MIS / glacial–interglacial older edges (years ago), present → past.
 * Warm stages → eemian art; cold stages → iceAge art.
 * After ~866 ka, synthesize ~41 kyr obliquity cycles out to 2.6 Ma.
 */
function buildPleistoceneClimateBands() {
  /** @type {{ id: string, file: string, olderEdge: { yearsAgo: number } }[]} */
  const bands = [];
  const fileFor = (id) => (id === "eemian" ? "eemian.jpeg" : "iceAge.jpeg");
  const push = (id, ya) => {
    bands.push({ id, file: fileFor(id), olderEdge: { yearsAgo: ya } });
  };

  // MIS-inspired edges (ka → years). Substages of MIS 5 included for visible cycling.
  const mis = [
    [71_000, "iceAge"], // MIS 2–4 last glacial
    [85_000, "eemian"], // MIS 5a
    [95_000, "iceAge"], // MIS 5b
    [105_000, "eemian"], // MIS 5c
    [115_000, "iceAge"], // MIS 5d
    [130_000, "eemian"], // MIS 5e classic Eemian
    [191_000, "iceAge"], // MIS 6
    [243_000, "eemian"], // MIS 7
    [300_000, "iceAge"], // MIS 8
    [337_000, "eemian"], // MIS 9
    [374_000, "iceAge"], // MIS 10
    [424_000, "eemian"], // MIS 11
    [478_000, "iceAge"], // MIS 12
    [533_000, "eemian"], // MIS 13
    [563_000, "iceAge"], // MIS 14
    [621_000, "eemian"], // MIS 15
    [676_000, "iceAge"], // MIS 16
    [712_000, "eemian"], // MIS 17
    [760_000, "iceAge"], // MIS 18
    [787_000, "eemian"], // MIS 19
    [810_000, "iceAge"], // MIS 20
    [866_000, "eemian"], // MIS 21
  ];
  for (const [ya, id] of mis) push(id, ya);

  // Early/Mid-Pleistocene: ~41 kyr cycles (longer glacial, shorter interglacial)
  let t = 866_000;
  let warm = false; // next stage after MIS 21 is glacial
  const oldYa = 2_600_000;
  while (t < oldYa) {
    const dur = warm ? 12_000 : 29_000;
    t = Math.min(oldYa, t + dur);
    push(warm ? "eemian" : "iceAge", t);
    warm = !warm;
  }
  return bands;
}

/**
 * Inline catalog (keep in sync with data/background-plates.json).
 * Ordered present → past. Each band spans from the previous olderEdge to its own.
 */
export const PLATE_CATALOG = {
  cacheTag: "20261211y",
  // Narrower crossfade bands at plate boundaries (roughly ~half prior width).
  fadeYearsRecent: 18,
  fadeYearsAntiquity: 45,
  fadeFracPaleo: 0.012,
  fadeYaMin: 400,
  fadeYaMax: 900_000,
  /** Tighter fades so short interglacials stay visible while scrubbing. */
  fadeYaMaxGlacial: 2_200,
  fadeFracGlacial: 0.005,
  bands: [
    // Shorter modern-city window (present → ~1980)
    { id: "city", file: "city.jpeg", olderEdge: { calendarYear: 1980 } },
    // Art Deco starts ~10 years earlier than before (was 1920)
    { id: "artDeco", file: "artdeco2.jpeg", olderEdge: { calendarYear: 1910 } },
    { id: "industrial", file: "industrial.jpeg", olderEdge: { calendarYear: 1800 } },
    // Renaissance ~1400–1600 (blends with industrial/medieval)
    { id: "renaissance", file: "renaissance.jpeg", olderEdge: { calendarYear: 1400 } },
    { id: "medieval", file: "medieval.jpeg", olderEdge: { calendarYear: 1000 } },
    { id: "darkAges", file: "darkAges.jpeg", olderEdge: { calendarYear: 500 } },
    { id: "classical", file: "classical.jpeg", olderEdge: { calendarYear: -500 } },
    { id: "preclassical", file: "preclassical.jpeg", olderEdge: { calendarYear: -3000 } },
    { id: "modernWild", file: "modernWild.jpeg", olderEdge: { yearsAgo: 10_000 } },
    ...buildPleistoceneClimateBands(),
    { id: "miocene", file: "miocene.jpeg", olderEdge: { yearsAgo: 23_000_000 } },
    { id: "oligocene", file: "oligocene.jpeg", olderEdge: { yearsAgo: 34_000_000 } },
    { id: "paleogene", file: "paleogene.jpeg", olderEdge: { yearsAgo: 66_000_000 } },
    { id: "cretaceous", file: "cretaceous.jpeg", olderEdge: { yearsAgo: 201_000_000 } },
    { id: "triassic", file: "triassic.jpeg", olderEdge: { yearsAgo: 260_000_000 } },
    // Deep Paleozoic → Precambrian (file name keeps user's carbinoferous spelling)
    { id: "carboniferous", file: "carbinoferous.jpeg", olderEdge: { yearsAgo: 359_000_000 } },
    { id: "devonian", file: "devonian.jpeg", olderEdge: { yearsAgo: 541_000_000 } },
    { id: "proterozoic", file: "proterozoic.jpeg", olderEdge: { yearsAgo: 2_500_000_000 } },
    { id: "archean", file: "archean.jpeg", olderEdge: { yearsAgo: 4_000_000_000 } },
    // Late Hadean ~4.0–4.1 bya (renamed file for cache bust after art replace)
    { id: "lateHadean", file: "latehadean2.jpeg", olderEdge: { yearsAgo: 4_100_000_000 } },
    { id: "hadean", file: "hadean.jpeg", olderEdge: { yearsAgo: 4_500_000_000 } },
    { id: "accretion", file: "accretion.jpeg", olderEdge: { yearsAgo: 4_600_000_000 } },
    // Pre-Earth / empty space: older than ~4.6 bya (age of Earth and beyond)
    { id: "emptySpace", file: "emptyspace.jpeg", olderEdge: null },
  ],
};

/** @type {{ id: string, lo: number, hi: number }[]} */
let segments = [];
/** @type {Map<string, string>} */
const srcById = new Map();

/** @type {HTMLElement | null} */
let rootEl = null;
/** @type {HTMLElement | null} */
let stageEl = null;
/** @type {HTMLElement | null} */
let moonEl = null;
/** @type {Map<string, HTMLElement>} */
const layerEls = new Map();
/** @type {Map<string, { w: number, h: number }>} */
const layerSizes = new Map();
/** Layers that already have background-image / decode started. */
const loadedLayers = new Set();
let idlePreloadStarted = false;
let lastId = "";
let resizeBound = false;
let presentYearCached = new Date().getFullYear();

const MOON_IMAGE_X = 0.86;
/** Narrow phones: pull moon left so it stays in the visible sky crop. */
const MOON_IMAGE_X_PHONE = 0.7;
const MOON_IMAGE_Y = 0.14;
const PHONE_MQ = "(max-width: 639px)";

function isPhoneLayout() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  try {
    return window.matchMedia(PHONE_MQ).matches;
  } catch {
    return false;
  }
}

rebuildSegments(presentYearCached);

/** @param {number} presentYear */
function rebuildSegments(presentYear) {
  const catalog = PLATE_CATALOG;
  const tag = catalog.cacheTag || "1";
  srcById.clear();
  /** @type {{ id: string, lo: number, hi: number }[]} */
  const segs = [];
  let lo = 0;
  for (const band of catalog.bands) {
    srcById.set(band.id, `/backgroundArt/${band.file}?v=${tag}`);
    let hi = Number.POSITIVE_INFINITY;
    if (band.olderEdge && band.olderEdge.yearsAgo != null) {
      hi = Math.max(lo, Number(band.olderEdge.yearsAgo));
    } else if (band.olderEdge && band.olderEdge.calendarYear != null) {
      hi = Math.max(lo, presentYear - Number(band.olderEdge.calendarYear));
    }
    if (hi > lo) {
      segs.push({ id: band.id, lo, hi });
      lo = hi;
    }
  }
  if (segs.length && Number.isFinite(segs[segs.length - 1].hi)) {
    const last = segs[segs.length - 1];
    segs.push({ id: last.id, lo, hi: Number.POSITIVE_INFINITY });
  }
  /** @type {{ id: string, lo: number, hi: number }[]} */
  const merged = [];
  for (const s of segs) {
    const prev = merged[merged.length - 1];
    if (prev && prev.id === s.id && prev.hi === s.lo) prev.hi = s.hi;
    else merged.push({ ...s });
  }
  segments = merged;
}

/**
 * @param {number} yearsAgo
 * @param {number} presentYear
 */
function locate(yearsAgo, presentYear) {
  if (presentYear !== presentYearCached) {
    presentYearCached = presentYear;
    rebuildSegments(presentYear);
  }
  const ya = Math.max(0, Number(yearsAgo) || 0);
  let index = segments.findIndex((s) => ya >= s.lo && ya < s.hi);
  if (index < 0) index = Math.max(0, segments.length - 1);
  return { ya, index, seg: segments[index], segs: segments };
}

/**
 * @param {number} boundaryYa
 * @param {string} [a]
 * @param {string} [b]
 */
function fadeHalfAt(boundaryYa, a, b) {
  const c = PLATE_CATALOG;
  const glacialPair =
    (a === "iceAge" || a === "eemian") &&
    (b === "iceAge" || b === "eemian");
  if (glacialPair) {
    return Math.min(
      c.fadeYaMaxGlacial ?? 5_000,
      Math.max(c.fadeYaMin, boundaryYa * (c.fadeFracGlacial ?? 0.01))
    );
  }
  if (boundaryYa <= 2500) return c.fadeYearsRecent;
  if (boundaryYa <= 6000) return c.fadeYearsAntiquity;
  return Math.min(
    c.fadeYaMax,
    Math.max(c.fadeYaMin, boundaryYa * c.fadeFracPaleo)
  );
}

/**
 * @param {number} yearsAgo
 * @param {number} [presentYear]
 */
export function backgroundIdForYearsAgo(
  yearsAgo,
  presentYear = presentYearCached
) {
  return locate(yearsAgo, presentYear).seg?.id || "city";
}

/**
 * @param {number} yearsAgo
 * @param {number} [presentYear]
 * @returns {Record<string, number>}
 */
export function backgroundWeightsForYearsAgo(
  yearsAgo,
  presentYear = presentYearCached
) {
  /** @type {Record<string, number>} */
  const weights = {};
  for (const id of srcById.keys()) weights[id] = 0;
  if (!segments.length) {
    weights.city = 1;
    return weights;
  }

  const { ya, index, seg, segs } = locate(yearsAgo, presentYear);
  /** @type {{ other: string, newerW: number, dist: number, otherIsNewer: boolean } | null} */
  let blend = null;

  if (index > 0) {
    const edge = seg.lo;
    const other = segs[index - 1].id;
    const fade = fadeHalfAt(edge, seg.id, other);
    const dist = ya - edge;
    if (dist <= fade) {
      blend = {
        other,
        newerW: Math.min(1, Math.max(0, (fade - dist) / (2 * fade))),
        dist,
        otherIsNewer: true,
      };
    }
  }
  if (index < segs.length - 1 && Number.isFinite(seg.hi)) {
    const edge = seg.hi;
    const other = segs[index + 1].id;
    const fade = fadeHalfAt(edge, seg.id, other);
    const dist = edge - ya;
    if (dist <= fade && (!blend || dist < blend.dist)) {
      blend = {
        other,
        newerW: Math.min(1, Math.max(0, 0.5 + dist / (2 * fade))),
        dist,
        otherIsNewer: false,
      };
    }
  }

  if (!blend || blend.other === seg.id) {
    weights[seg.id] = 1;
    return weights;
  }
  if (blend.otherIsNewer) {
    weights[blend.other] = blend.newerW;
    weights[seg.id] = 1 - blend.newerW;
  } else {
    weights[seg.id] = blend.newerW;
    weights[blend.other] = 1 - blend.newerW;
  }
  return weights;
}

/** Strip every .bg-art node (including ones left by a stale cached module). */
function removeAllBgArtNodes() {
  document.querySelectorAll(".bg-art").forEach((n) => n.remove());
}

export function ensureBackgroundArt() {
  // Kill zombie stacks from stale cached modules (timeBg/eraPlates/periodArt).
  // Those paint *above* an earlier stack in DOM order and stay stuck on city
  // while scrub updates go to a buried node.
  document.querySelectorAll(".bg-art").forEach((n) => {
    if (n !== rootEl) n.remove();
  });

  if (rootEl && document.body.contains(rootEl)) return rootEl;

  removeAllBgArtNodes();
  rootEl = null;
  stageEl = null;
  moonEl = null;
  layerEls.clear();
  loadedLayers.clear();
  idlePreloadStarted = false;
  lastId = "";

  rootEl = document.createElement("div");
  rootEl.className = "bg-art";
  rootEl.setAttribute("aria-hidden", "true");
  rootEl.dataset.platesModule = "plates";

  stageEl = document.createElement("div");
  stageEl.className = "bg-art__stage";

  for (const id of srcById.keys()) {
    const el = document.createElement("div");
    el.className = `bg-art__layer bg-art__layer--${id}`;
    el.style.opacity = "0";
    stageEl.appendChild(el);
    layerEls.set(id, el);
  }
  // Only decode the present-day plate on boot; others load on demand / idle.
  ensureLayerImage("city");

  moonEl = document.createElement("canvas");
  moonEl.className = "bg-art__moon";
  moonEl.setAttribute("aria-hidden", "true");
  const info = drawPixelMoon(moonEl, new Date(), 32);
  moonEl.title = info.name;
  stageEl.appendChild(moonEl);

  rootEl.appendChild(stageEl);
  const wash = document.createElement("div");
  wash.className = "bg-art__wash";
  rootEl.appendChild(wash);

  document.body.prepend(rootEl);
  lockViewportScroll();
  bindStageLayout();
  layoutBackgroundStage();
  setBackgroundForYearsAgo(0, presentYearCached);
  return rootEl;
}

/**
 * Attach and decode a plate image the first time it is needed.
 * @param {string} id
 */
function ensureLayerImage(id) {
  if (!id || loadedLayers.has(id)) return;
  const el = layerEls.get(id);
  const src = srcById.get(id);
  if (!el || !src) return;
  loadedLayers.add(id);
  el.style.backgroundImage = `url("${src}")`;
  preloadLayerSize(id, src);
}

/** After city is ready, quietly warm the rest so scrubbing stays smooth. */
function scheduleIdlePreload() {
  if (idlePreloadStarted) return;
  idlePreloadStarted = true;
  const ids = [...srcById.keys()].filter((id) => id !== "city");
  let i = 0;
  const pump = () => {
    if (i >= ids.length) return;
    ensureLayerImage(ids[i++]);
    if (i < ids.length) {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(pump, { timeout: 1200 });
      } else {
        window.setTimeout(pump, 180);
      }
    }
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(pump, { timeout: 1500 });
  } else {
    window.setTimeout(pump, 400);
  }
}

/** @param {string} id @param {string | undefined} src */
function preloadLayerSize(id, src) {
  if (!src) return;
  const img = new Image();
  img.onload = () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      layerSizes.set(id, { w: img.naturalWidth, h: img.naturalHeight });
      if (id === lastId || !lastId) layoutBackgroundStage();
    }
    if (id === "city") scheduleIdlePreload();
  };
  img.onerror = () => {
    if (id === "city") scheduleIdlePreload();
  };
  img.src = src;
}

function bindStageLayout() {
  if (resizeBound) return;
  resizeBound = true;
  window.addEventListener("resize", layoutBackgroundStage, { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", layoutBackgroundStage, {
      passive: true,
    });
  }
}

export function layoutBackgroundStage() {
  if (!stageEl || !moonEl) return;
  const vw = window.innerWidth || document.documentElement.clientWidth || 1;
  const vh = window.innerHeight || document.documentElement.clientHeight || 1;
  const size =
    layerSizes.get(lastId) || layerSizes.get("city") || { w: 1600, h: 2400 };
  const scale = Math.max(vw / size.w, vh / size.h);
  const sw = size.w * scale;
  const sh = size.h * scale;
  stageEl.style.width = `${sw}px`;
  stageEl.style.height = `${sh}px`;
  stageEl.style.left = `${(vw - sw) / 2}px`;
  stageEl.style.top = `${(vh - sh) / 2}px`;
  const moonSize = Math.min(
    64,
    Math.max(44, Math.round(Math.min(vw, vh) * 0.11))
  );
  moonEl.style.width = `${moonSize}px`;
  moonEl.style.height = `${moonSize}px`;
  const moonX = isPhoneLayout() ? MOON_IMAGE_X_PHONE : MOON_IMAGE_X;
  moonEl.style.left = `${moonX * sw - moonSize / 2}px`;
  moonEl.style.top = `${MOON_IMAGE_Y * sh - moonSize / 2}px`;
  moonEl.style.right = "auto";
}

/**
 * Resolve once the present-day (city) plate has decoded so the first paint
 * does not flash an empty/dark frame on slow mobile networks.
 * @param {{ timeoutMs?: number, minMs?: number }} [opts]
 * @returns {Promise<void>}
 */
export function whenBackgroundReady(opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 2500;
  const minMs = opts.minMs ?? 350;
  ensureBackgroundArt();
  const started = Date.now();
  const src = srcById.get("city");

  const waitImage = new Promise((resolve) => {
    if (!src) {
      resolve();
      return;
    }
    const img = new Image();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    img.onload = done;
    img.onerror = done;
    img.src = src;
    if (img.complete && img.naturalWidth > 0) done();
  });

  const waitTimeout = new Promise((resolve) => {
    window.setTimeout(resolve, timeoutMs);
  });

  return Promise.race([waitImage, waitTimeout]).then(async () => {
    const elapsed = Date.now() - started;
    if (elapsed < minMs) {
      await new Promise((r) => window.setTimeout(r, minMs - elapsed));
    }
  });
}

export function lockViewportScroll() {
  const html = document.documentElement;
  html.style.overflow = "hidden";
  html.style.height = "100%";
  html.style.overscrollBehavior = "none";
  document.body.style.overflow = "hidden";
  document.body.style.position = "fixed";
  document.body.style.inset = "0";
  document.body.style.width = "100%";
  document.body.style.height = "100%";
  document.body.style.overscrollBehavior = "none";
  document.body.style.touchAction = "manipulation";

  if (!window.__histotapScrollLock) {
    window.__histotapScrollLock = true;
    const allow = (t) =>
      t instanceof Element &&
      (t.closest(".slider-track") ||
        t.closest(".slider-main-wrap") ||
        t.closest(".btn") ||
        t.closest("a") ||
        t.closest(".screen-reveal") ||
        t.closest(".screen-results"));
    document.addEventListener(
      "touchmove",
      (ev) => {
        if (!allow(ev.target)) ev.preventDefault();
      },
      { passive: false }
    );
  }
}

/**
 * @param {number} yearsAgo
 * @param {number} [presentYear]
 */
export function setBackgroundForYearsAgo(yearsAgo, presentYear) {
  if (presentYear != null && Number.isFinite(presentYear)) {
    presentYearCached = presentYear;
  }
  ensureBackgroundArt();
  const ya =
    yearsAgo == null || !Number.isFinite(Number(yearsAgo))
      ? 0
      : Math.max(0, Number(yearsAgo));
  const weights = backgroundWeightsForYearsAgo(ya, presentYearCached);
  let topId = "city";
  let topW = -1;
  for (const [id, el] of layerEls) {
    const w = weights[id] ?? 0;
    if (w > 0) ensureLayerImage(id);
    el.style.opacity = String(w);
    if (w > topW) {
      topW = w;
      topId = id;
    }
  }
  if (topId !== lastId) {
    lastId = topId;
    document.documentElement.dataset.bgArt = topId;
    layoutBackgroundStage();
  }
}

export function resetBackgroundArt(presentYear = new Date().getFullYear()) {
  setBackgroundForYearsAgo(0, presentYear);
}
