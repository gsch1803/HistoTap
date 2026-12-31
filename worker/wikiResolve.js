/**
 * Resolve a history event to an English Wikipedia article plus up to three
 * freely licensed candidate images. Worker-safe: only uses fetch.
 */

import { normalizeTitle } from "./eventNormalize.js";
import { ARTICLE_OVERRIDES } from "./wikiArticles.js";

export const WIKI_IMAGE_COUNT = 3;

const API = "https://en.wikipedia.org/w/api.php";
const REST = "https://en.wikipedia.org/api/rest_v1";
const USER_AGENT = "HistoTap/1.0 (https://github.com/gsch1803/HistoTap)";
const THUMB_WIDTH = 960;
const MIN_WIDTH = 320;
const MIN_HEIGHT = 220;
/** imageinfo accepts 50 titles; media lists on long articles can exceed that. */
const MAX_FILES_PER_PAGE = 40;
const MAX_RELATED_PAGES = 2;

/** Words that describe what happened rather than naming the subject. */
const ACTION_WORDS = new Set(
  (
    "a an the of in on at to for and or from by with as first ever earliest oldest " +
    "when did do does was were is are be been being that which who its their his her " +
    "invented invent invents invention domesticated domesticate domestication " +
    "cultivated published publishes publish issued issues founded founds proclaimed " +
    "begins begin began beginning starts start ends end ended appear appears evolve " +
    "evolves evolved form forms formed erected built carved completed complete " +
    "spreads spread wins win won defeat defeats receives receive sends send " +
    "demonstrates demonstrate discovers discover smelted baked brewed created " +
    "introduced introduce becomes become enters enter mass practical cheap known " +
    "used use make made taken held finished enacted deposed minted peak peaks " +
    "occur occurs reach reaches world human humans ancestors"
  ).split(" ")
);

const BAD_ARTICLE_TITLE =
  /^(list of|lists of|outline of|index of|timeline of|category:|\d{1,4}s?( bc)?$)|\((film|album|song|novel|band|video game|tv series|disambiguation)\)|in popular culture|reenactment|anniversary/i;

const SKIP_FILE_TOKENS = new Set(
  (
    "icon icons logo logos flag flags map maps locator location locationmap " +
    "symbol symbols emblem signature autograph wikisource wiktionary wikiquote " +
    "wikinews wikibooks wikiversity wikivoyage wikidata commons padlock ambox " +
    "disambig question stub pictogram button chart graph orthographic blason banner"
  ).split(" ")
);

/**
 * @param {typeof fetch} fetchImpl
 * @param {{ count: number }} [meter] counts outbound requests
 */
function makeClient(fetchImpl, meter) {
  async function getJson(url) {
    if (meter) meter.count += 1;
    const res = await fetchImpl(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Wikipedia ${res.status}`);
    return res.json();
  }
  return {
    query(params) {
      const url = new URL(API);
      url.search = new URLSearchParams({
        action: "query",
        format: "json",
        formatversion: "2",
        ...params,
      }).toString();
      return getJson(url.toString());
    },
    mediaList(title) {
      const slug = encodeURIComponent(title.replace(/ /g, "_"));
      return getJson(`${REST}/page/media-list/${slug}`);
    },
  };
}

/** @param {string} raw */
function contentTokens(raw) {
  return normalizeTitle(raw)
    .split(" ")
    .filter((t) => t.length > 1 && !ACTION_WORDS.has(t))
    .map(stem);
}

/** @param {string} t */
function stem(t) {
  if (t.length > 4 && t.endsWith("ies")) return `${t.slice(0, -3)}y`;
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

/** @param {string} word */
function isActionWord(word) {
  return ACTION_WORDS.has(word.toLowerCase().replace(/[^a-z']/g, ""));
}

/**
 * "Han dynasty founded" → "Han dynasty". Interior words stay so names such as
 * "Battle of Hastings" survive.
 * @param {string} phrase
 */
function trimActionWords(phrase) {
  const words = phrase.split(" ");
  while (words.length && isActionWord(words[0])) words.shift();
  while (words.length && isActionWord(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/**
 * Exact-title guesses and full-text search strings, most specific first.
 * @param {string} title
 */
export function subjectQueries(title) {
  const head = String(title || "")
    .replace(/^when (did|was|were)\s+/i, "")
    .split(/[,(:;]/)[0]
    .replace(/~?\d+(\.\d+)?%?/g, (m) => (/%|~/.test(m) ? "" : m))
    .replace(/\s+/g, " ")
    .trim();
  const beforePlace = head.split(/\s+(?:in|at|from|into)\s+/i)[0];
  const subject = trimActionWords(beforePlace);
  const keywords = head
    .split(" ")
    .filter((w) => !isActionWord(w))
    .join(" ");
  const exact = [
    ...new Set([head, trimActionWords(head), subject].filter(Boolean)),
  ];
  const search = [...new Set([head, keywords, subject].filter(Boolean))];
  return { exact, search };
}

/** @param {any} page */
function usablePage(page) {
  return Boolean(
    page &&
      !page.missing &&
      !page.invalid &&
      page.ns === 0 &&
      !(page.pageprops && "disambiguation" in page.pageprops) &&
      !BAD_ARTICLE_TITLE.test(page.title)
  );
}

/**
 * @param {ReturnType<typeof makeClient>} client
 * @param {string[]} titles
 * @returns {Promise<string | null>}
 */
async function lookupExact(client, titles) {
  if (!titles.length) return null;
  const data = await client.query({
    titles: titles.join("|"),
    redirects: "1",
    prop: "pageprops",
  });
  const q = data?.query;
  if (!q) return null;
  const moved = new Map();
  for (const step of [...(q.normalized || []), ...(q.redirects || [])]) {
    moved.set(step.from, step.to);
  }
  const byTitle = new Map((q.pages || []).map((p) => [p.title, p]));
  for (const wanted of titles) {
    let t = wanted;
    for (let i = 0; i < 4 && moved.has(t); i++) t = moved.get(t);
    if (usablePage(byTitle.get(t))) return t;
  }
  return null;
}

/**
 * @param {any[]} pages search results
 * @param {string} title
 * @param {string} prompt
 * @returns {string[]} article titles, best first
 */
export function rankSearchPages(pages, title, prompt) {
  const titleSet = new Set(contentTokens(title));
  const promptSet = new Set(contentTokens(prompt));
  return (pages || [])
    .filter(usablePage)
    .map((page) => {
      const tokens = contentTokens(page.title);
      const inTitle = tokens.filter((t) => titleSet.has(t)).length;
      const inPrompt = tokens.filter((t) => titleSet.has(t) || promptSet.has(t)).length;
      if (!tokens.length || !inPrompt) return null;
      const precision = inPrompt / tokens.length;
      const recall = titleSet.size ? inTitle / titleSet.size : 0;
      const rank = 1 / (1 + (Number(page.index) || 1));
      return {
        title: page.title,
        score: 2 * precision + 2 * recall + 2 * rank,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.title);
}

/**
 * @param {ReturnType<typeof makeClient>} client
 * @param {string} search
 * @param {number} [limit]
 */
async function searchPages(client, search, limit = 8) {
  const data = await client.query({
    generator: "search",
    gsrsearch: search,
    gsrlimit: String(limit),
    gsrnamespace: "0",
    prop: "pageprops",
  });
  return data?.query?.pages || [];
}

/**
 * @param {ReturnType<typeof makeClient>} client
 * @param {{ title: string, prompt?: string }} subject
 * @returns {Promise<string | null>}
 */
async function findArticle(client, subject) {
  const normalized = normalizeTitle(subject.title);
  const override = ARTICLE_OVERRIDES.find(([re]) => re.test(normalized))?.[1];
  if (override) {
    const hit = await lookupExact(client, [override]);
    if (hit) return hit;
  }
  const { exact, search } = subjectQueries(subject.title);
  const direct = await lookupExact(client, exact);
  if (direct) return direct;
  for (const q of search) {
    const ranked = rankSearchPages(
      await searchPages(client, q),
      subject.title,
      subject.prompt || ""
    );
    if (ranked.length) return ranked[0];
  }
  return null;
}

/** @param {string} fileTitle */
export function isDecorativeFile(fileTitle) {
  const name = String(fileTitle || "").replace(/^File:/i, "");
  if (/\.(svg|gif|ogg|ogv|webm|pdf|djvu|mid|wav|mp3)$/i.test(name)) return true;
  if (/coat[ _-]of[ _-]arms|location[ _-]map|locator|question[ _-]book/i.test(name)) {
    return true;
  }
  const tokens = name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/);
  return tokens.some((t) => SKIP_FILE_TOKENS.has(t));
}

/** @param {unknown} html */
function plainText(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** @param {string} url */
function cleanUrl(url) {
  const u = new URL(url, "https://en.wikipedia.org");
  for (const key of [...u.searchParams.keys()]) {
    if (key.startsWith("utm_")) u.searchParams.delete(key);
  }
  return u.toString();
}

/**
 * @param {any} page imageinfo result
 * @returns {object | null} candidate, or null when it should not be offered
 */
export function toCandidate(page) {
  const info = page?.imageinfo?.[0];
  if (!info || isDecorativeFile(page.title)) return null;
  if (!/^image\/(jpeg|png|tiff|webp)$/i.test(String(info.mime || ""))) return null;
  const width = Number(info.width) || 0;
  const height = Number(info.height) || 0;
  if (width < MIN_WIDTH || height < MIN_HEIGHT) return null;
  const ratio = width / height;
  if (ratio > 3.2 || ratio < 0.35) return null;
  const meta = info.extmetadata || {};
  // Fair-use uploads are not licensed for reuse in the game.
  if (String(meta.NonFree?.value || "").toLowerCase() === "true") return null;
  const src = info.thumburl || info.url;
  if (!src) return null;
  const license = plainText(meta.LicenseShortName?.value);
  const artist = plainText(meta.Artist?.value).slice(0, 120);
  return {
    file: String(page.title || ""),
    src: cleanUrl(src),
    width: Number(info.thumbwidth) || width,
    height: Number(info.thumbheight) || height,
    license: license || "See file page",
    licenseUrl: String(meta.LicenseUrl?.value || ""),
    artist,
    pageUrl: info.descriptionurl ? cleanUrl(info.descriptionurl) : "",
  };
}

/**
 * Usable images from one article, in reading order with the lead image first.
 * @param {ReturnType<typeof makeClient>} client
 * @param {string} article
 */
async function articleImages(client, article) {
  const media = await client.mediaList(article);
  const items = (media?.items || [])
    .filter(
      (m) =>
        m.type === "image" &&
        m.showInGallery !== false &&
        !isDecorativeFile(m.title) &&
        !/\b(map|locator|flag|logo)\b/i.test(m.caption?.text || "")
    )
    .sort((a, b) => Number(Boolean(b.leadImage)) - Number(Boolean(a.leadImage)))
    .slice(0, MAX_FILES_PER_PAGE);
  if (!items.length) return [];
  const data = await client.query({
    titles: items.map((m) => m.title.replace(/_/g, " ")).join("|"),
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: String(THUMB_WIDTH),
    iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|NonFree",
  });
  const byFile = new Map(
    (data?.query?.pages || []).map((p) => [String(p.title), p])
  );
  const out = [];
  for (const item of items) {
    const candidate = toCandidate(byFile.get(item.title.replace(/_/g, " ")));
    if (!candidate) continue;
    candidate.caption = plainText(item.caption?.text).replace(/\[\d+\]/g, "").slice(0, 200);
    out.push(candidate);
  }
  return out;
}

/**
 * @param {{ title: string, prompt?: string }} subject
 * @param {{ fetchImpl?: typeof fetch, meter?: { count: number } }} [opts]
 * @returns {Promise<null | { articleTitle: string, articleUrl: string, images: object[] }>}
 */
export async function resolveWikiMedia(subject, opts = {}) {
  const client = makeClient(opts.fetchImpl || ((...a) => fetch(...a)), opts.meter);
  const article = await findArticle(client, subject);
  if (!article) return null;

  const images = [];
  const seen = new Set();
  const add = (list) => {
    for (const image of list) {
      if (images.length >= WIKI_IMAGE_COUNT) return;
      if (seen.has(image.file)) continue;
      seen.add(image.file);
      images.push(image);
    }
  };
  add(await articleImages(client, article));

  if (images.length < WIKI_IMAGE_COUNT) {
    const related = (await searchPages(client, `morelike:${article}`, 5))
      .filter((p) => usablePage(p) && p.title !== article)
      .sort((a, b) => a.index - b.index)
      .slice(0, MAX_RELATED_PAGES);
    for (const page of related) {
      if (images.length >= WIKI_IMAGE_COUNT) break;
      add(await articleImages(client, page.title));
    }
  }

  return {
    articleTitle: article,
    articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(
      article.replace(/ /g, "_")
    ).replace(/%2C/g, ",").replace(/%3A/g, ":")}`,
    images,
  };
}
