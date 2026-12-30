/**
 * Map any playable event to exactly one of the nine categories the static
 * schedule days have always shown. Shared by the Worker (/api/puzzle) and the
 * round screen, so both resolve the same category.
 *
 * Queue cards carry free-text themes ("Natural history / disasters / …",
 * "wars_power_borders", "Social change") or a placeholder "culture". Raw theme
 * text is never displayed.
 */

export const TYPE_LABELS = Object.freeze({
  war: "War",
  religion: "Religion",
  politics: "Politics",
  science_tech: "Science & tech",
  natural_history: "Natural history",
  culture: "Culture",
  exploration: "Exploration",
  disaster: "Disaster",
  economy: "Economy",
});

const DEFAULT_TYPE = "culture";

/** @param {unknown} key */
function isTypeKey(key) {
  return (
    typeof key === "string" &&
    Object.prototype.hasOwnProperty.call(TYPE_LABELS, key)
  );
}

/** Separators that join several categories in one theme string. */
const THEME_SEPARATORS =
  /[/|,;+&·•:()[\]–—>]|\s-\s|\s(?:and|or)\s/i;

/**
 * Theme vocabulary → category. Checked against each segment in order, so the
 * first recognized segment of a multi-theme string wins.
 * @type {Array<[string, RegExp]>}
 */
const THEME_RULES = [
  ["natural_history", /\b(natural|nature|earth|geolog\w*|paleo\w*|evolution\w*|extinction\w*|climate|ecolog\w*|biolog\w*|wildlife|planet\w*|cosmic|astronom\w*|ice age|prehistoric life|deep time|prehistory)\b/],
  ["disaster", /\b(disasters?|catastroph\w*|cataclysm\w*|plagues?|pandemics?|epidemics?|famines?|volcan\w*|earthquakes?)\b/],
  ["war", /\b(wars?|warfare|battles?|military|conflicts?|conquests?|combat)\b/],
  ["science_tech", /\b(scien\w*|tech\w*|medic\w*|inventions?|innovations?|engineering|materials?|energy|health|math\w*|discover\w*|communication|transport\w*|space|computing|tools?)\b/],
  ["economy", /\b(econom\w*|trade|trading|commerce|commercial|financ\w*|money|industr\w*|agricultur\w*|farming|food|domesticat\w*|business|infrastructure|exchange|markets?)\b/],
  ["exploration", /\b(explor\w*|voyages?|migrat\w*|navigation|travel|dispersals?|settlement|coloniz\w*)\b/],
  ["religion", /\b(religio\w*|faith|spiritual\w*|myth\w*|beliefs?|church)\b/],
  ["politics", /\b(politic\w*|geopolitic\w*|power|borders?|law|laws|legal|government|governance|state|states|statecraft|empires?|diplomacy|rights|reform\w*|revolutions?|rulers?|leadership|social change|social|civil rights|dynast\w*|kingdoms?)\b/],
  ["culture", /\b(cultur\w*|arts?|architect\w*|monuments?|philosoph\w*|literature|music|sports?|language|ideas|everyday|society|daily life|lifestyle|entertainment|education)\b/],
];

/**
 * Broad queue themes that span several categories. The card's own text picks
 * among `allowed`; `fallback` applies when nothing matches.
 * @type {Array<{ match: RegExp, allowed: string[], fallback: string }>}
 */
const BROAD_THEMES = [
  {
    match: /^wars? power/,
    allowed: ["war", "politics"],
    fallback: "war",
  },
  {
    match: /^natural history disasters?/,
    allowed: ["natural_history", "disaster"],
    fallback: "natural_history",
  },
  {
    match: /^religion law/,
    allowed: ["religion", "politics", "culture", "science_tech"],
    fallback: "religion",
  },
  {
    match: /^exploration exchange/,
    allowed: ["exploration", "economy"],
    fallback: "exploration",
  },
  {
    match: /^science medicine/,
    allowed: ["science_tech", "disaster"],
    fallback: "science_tech",
  },
  {
    match: /^(ancient|deep time|human prehistory|prehistory)\b.*\b(foundations?|deep time|prehistory)\b/,
    allowed: Object.keys(TYPE_LABELS),
    fallback: "",
  },
  {
    match: /^everyday firsts?/,
    allowed: ["science_tech", "economy", "culture"],
    fallback: "culture",
  },
  {
    match: /^social change/,
    allowed: ["politics", "economy", "culture"],
    fallback: "politics",
  },
];

/**
 * Keyword rules for a card's title and prompt, modeled on how the static
 * events were categorized. Order breaks ties.
 * @type {Array<[string, RegExp]>}
 */
const CONTENT_RULES = [
  ["disaster", /\b(plague|pandemic|epidemic|black death|famine|blight|erupt\w*|earthquake|tsunami|vesuvius|pompeii|genocide|hurricane|wildfire)\b/g],
  ["natural_history", /\b(extinct\w*|evolv\w*|evolution\w*|species|supercontinent|pangaea|pangea|glacia\w*|ice age|ice sheets?|dinosaurs?|mammoths?|mammals?|vertebrates?|multicellular|eukaryot\w*|mitochondri\w*|chloroplasts?|endosymbiosis|photosynthe\w*|cambrian|neanderthals?|homo sapiens|homo erectus|bipedal\w*|walking upright|megafloods?|desert|rising seas|younger dryas|giant impact|asteroid|die out|died out|supervolcano)\b/g],
  ["economy", /\b(domesticat\w*|cultivat\w*|farming|farmers?|agricultur\w*|irrigat\w*|crops?|coins?|coinage|minted|money|currency|bank\w*|trade|trading|merchants?|silk road|canal|stock|wall street|great depression|econom\w*|industrial revolution|railroad|railway|company|corporation|exchange|bread|beer|wine)\b/g],
  ["science_tech", /\b(invent\w*|patent\w*|vaccin\w*|antibiotic\w*|penicillin|insulin|clinical|medicine|surgery|anesthe\w*|electric\w*|battery|engine|steam|telegraph|telephone|radio|transistor|circuit|computer\w*|internet|satellite|sputnik|gps|rocket|apollo|in space|photograph\w*|printing|print\w*|telescope|microscope|theory|relativity|periodic table|galaxies|physic\w*|chemi\w*|dna|smelt\w*|steel|bronze|concrete|pottery|tools?|wheel|compass|writing|alphabet|script|cuneiform|controlled fire|control fire|flight|airplane|aircraft|calendar|discover\w*|scientist\w*|clothes|gunpowder|dynamite)\b/g],
  ["war", /\b(wars?|warfare|battles?|siege|invad\w*|invasion|defeat\w*|conquer\w*|conquest\w*|armies|army|soldiers?|troops|forces|attack\w*|bomb\w*|crusade\w*|raid\w*|captur\w*|surrender\w*|naval|d day|wins? at|won at|falls? to|fell to|destroys?|destroyed)\b/g],
  ["religion", /\b(buddh\w*|christ\w*|jesus|islam\w*|muslim|muhammad|jewish|judaism|hindu\w*|confuci\w*|church|pope|bible|scriptures?|gospel|quran|koran|reformation|luther|religio\w*|prophet|worship|temple|shrine|stonehenge|stone circle|edict of milan|schism)\b/g],
  ["exploration", /\b(explor\w*|expedition\w*|voyages?|circumnavigat\w*|columbus|magellan|zheng he|vasco da gama|navigat\w*|migrat\w*|out of africa|expand from africa|first settle|first reach\w*|enter the americas|settlers?)\b/g],
  ["politics", /\b(empires?|emperor|imperial|kingdoms?|king|queen|dynast\w*|pharaoh|ruler|rule|crown\w*|proclaim\w*|republic|independence|independen\w*|revolution|treaty|peace of|constitution|parliament|senate|democra\w*|election|suffrage|rights|amendment|law|laws|legal|code|decree|enacted|aboli\w*|emancipat\w*|apartheid|unif\w*|uniting|founded|founding|restoration|conference|league of nations|united nations|manifesto|deposed|assassinat\w*|president|government|state|pyramid of giza|great pyramid)\b/g],
  ["culture", /\b(olympic\w*|games|paint\w*|art|cave art|sculpt\w*|statue|figurine|music|literature|novel|poem|epic|philosoph\w*|socrates|plato|aristotle|enlightenment|library|universit\w*|tomb|monument|cathedral|cities|city|urban|settlement|festival|film|museum|theater|theatre)\b/g],
];

/** Unambiguous signals in the title or lead clause that outrank scoring. */
const STRONG_RULES = [
  ["politics", /\b(treaty of|peace of|armistice)\b/],
  ["war", /\bbattles? of\b/],
];

/**
 * Human milestones that can fall in deep time or prehistory. These phrases
 * are specific enough to match anywhere in the prompt.
 */
const EARLY_HUMAN_RULES = [
  ["exploration", /\b(out of africa|expand\w* from africa|humans first (settle|reach)\w*)\b/],
  ["science_tech", /\b(stone tools?|controlled fire|control fire)\b/],
];

/** @param {unknown} raw */
function themeText(raw) {
  if (Array.isArray(raw)) return raw.map(themeText).filter(Boolean).join(" / ");
  if (raw == null || typeof raw === "object") return "";
  return String(raw).trim();
}

/** Lowercase words separated by single spaces. */
function normalize(raw) {
  return String(raw || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]s\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * @param {unknown} raw
 * @returns {string[]}
 */
export function themeSegments(raw) {
  return themeText(raw)
    .split(THEME_SEPARATORS)
    .map(normalize)
    .filter(Boolean);
}

/**
 * Category named by one normalized theme segment, or "".
 * @param {string} segment
 */
function typeForSegment(segment) {
  const key = segment.replace(/ /g, "_");
  if (isTypeKey(key)) return key;
  // Earliest keyword in the segment wins ("wars power borders" → war).
  let best = "";
  let bestAt = Infinity;
  for (const [type, re] of THEME_RULES) {
    const m = re.exec(segment);
    if (m && m.index < bestAt) {
      best = type;
      bestAt = m.index;
    }
  }
  return best;
}

/**
 * Category named by a type key or theme string alone, or "" when unknown.
 * @param {unknown} raw
 * @returns {string}
 */
export function primaryTypeKey(raw) {
  const text = themeText(raw);
  if (!text) return "";
  if (isTypeKey(text)) return text;
  const whole = normalize(text);
  const broad = BROAD_THEMES.find((t) => t.match.test(whole));
  if (broad?.fallback) return broad.fallback;
  for (const segment of themeSegments(text)) {
    const type = typeForSegment(segment);
    if (type) return type;
  }
  return "";
}

/** @param {Record<string, any>} item */
function yearsAgoOf(item) {
  const a = item?.answer;
  const n = Number(a?.amount);
  if (!a || !Number.isFinite(n)) return NaN;
  switch (a.unit) {
    case "CE":
    case "AD":
      return 2026 - n;
    case "BCE":
    case "BC":
      return 2025 + n;
    case "kya":
      return n * 1e3;
    case "mya":
      return n * 1e6;
    case "bya":
      return n * 1e9;
    default:
      return NaN;
  }
}

/** Older than any human-made event. */
const PRE_HUMAN_YEARS = 4e6;

/** @param {Record<string, any>} item */
function isDeepTime(item) {
  return item?.queue_era === "deep_time" || yearsAgoOf(item) >= 1e6;
}

/** @param {Record<string, any>} item */
function contentOf(item) {
  const prompt = String(item?.event || item?.prompt || "");
  const cut = prompt.indexOf(",");
  const lead = normalize(cut > 0 ? prompt.slice(0, cut) : prompt);
  const rest = cut > 0 ? normalize(prompt.slice(cut + 1)) : "";
  // Gold titles are clipped copies of the prompt; don't count them twice.
  const rawTitle = normalize(item?.title || "");
  const title = `${lead} ${rest}`.includes(rawTitle) ? "" : rawTitle;
  return { lead, rest, title };
}

/**
 * @param {Array<[string, RegExp]>} rules
 * @param {string} text
 * @param {string[] | null} allowed
 */
function firstMatch(rules, text, allowed) {
  for (const [type, re] of rules) {
    if (allowed && !allowed.includes(type)) continue;
    if (re.test(text)) return type;
  }
  return "";
}

/**
 * Best category for a card's text among `allowed`, or "".
 * The lead clause (before the first comma) carries the event itself; later
 * clauses mostly describe consequences, so they count for less.
 * @param {Record<string, any>} item
 * @param {string[] | null} allowed
 */
function inferFromContent(item, allowed) {
  const { lead, rest, title } = contentOf(item);
  const strong =
    firstMatch(STRONG_RULES, `${lead} ${title}`, allowed) ||
    firstMatch(EARLY_HUMAN_RULES, `${lead} ${rest} ${title}`, allowed);
  if (strong) return strong;

  let best = "";
  let bestScore = 0;
  for (const [type, re] of CONTENT_RULES) {
    if (allowed && !allowed.includes(type)) continue;
    const hits = (text) => new Set(text.match(re) || []).size;
    const score = hits(lead) * 3 + hits(title) * 2 + hits(rest);
    if (score > bestScore) {
      best = type;
      bestScore = score;
    }
  }
  return best;
}

/** @param {Record<string, any>} item */
function fallbackForEra(item) {
  const ya = yearsAgoOf(item);
  if (item?.era === "prehistory" || (Number.isFinite(ya) && ya > 14000)) {
    return "natural_history";
  }
  return DEFAULT_TYPE;
}

/**
 * Gold imports carry no theme and are stored with "culture" as a placeholder.
 * @param {Record<string, any>} item
 */
function hasPlaceholderType(item) {
  return String(item?.id || "").startsWith("gold_");
}

/**
 * The single category key for a playable event. Always one of TYPE_LABELS.
 * Feeding the result back in as `type` returns the same key.
 * @param {Record<string, any> | null | undefined} item
 * @returns {string}
 */
export function categoryKeyForItem(item) {
  if (!item || typeof item !== "object") return DEFAULT_TYPE;
  const raw = themeText(item.type) || themeText(item.theme);

  if (isTypeKey(raw) && !(raw === DEFAULT_TYPE && hasPlaceholderType(item))) {
    return raw;
  }
  const theme = isTypeKey(raw) ? "" : raw;
  const named = theme ? primaryTypeKey(theme) : "";

  if (isDeepTime(item)) {
    if (named === "disaster") return named;
    if (yearsAgoOf(item) > PRE_HUMAN_YEARS) return "natural_history";
    const { lead, rest, title } = contentOf(item);
    return (
      firstMatch(EARLY_HUMAN_RULES, `${lead} ${rest} ${title}`, null) ||
      "natural_history"
    );
  }

  if (theme) {
    const whole = normalize(theme);
    const broad = BROAD_THEMES.find((t) => t.match.test(whole));
    if (broad) {
      const inferred = inferFromContent(item, broad.allowed) || broad.fallback;
      if (inferred) return inferred;
    } else if (named) {
      return named;
    }
  }
  return inferFromContent(item, null) || fallbackForEra(item);
}

/**
 * Display label for the round header. Always one of the nine fixed labels.
 * @param {Record<string, any> | null | undefined} item
 * @returns {string}
 */
export function categoryLabelForItem(item) {
  return TYPE_LABELS[categoryKeyForItem(item)];
}

/**
 * Copy of an event for serving, with `type` set to its single category.
 * The input object is left untouched.
 * @template {Record<string, any>} T
 * @param {T} item
 * @returns {T}
 */
export function withFixedCategory(item) {
  if (!item || typeof item !== "object") return item;
  const { theme: _theme, ...rest } = item;
  return /** @type {T} */ ({ ...rest, type: categoryKeyForItem(item) });
}
