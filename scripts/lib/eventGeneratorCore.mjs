/**
 * Worker-safe pure helpers for HistoTap taste-fit event generation.
 * No Node fs/path — importable from Cloudflare Workers and Node CLI.
 */

export const ERA_KEYS = ["deep_time", "prehistory", "ancient", "more_recent"];

export const DEFAULT_ERA_QUOTAS = {
  deep_time: 0.2,
  prehistory: 0.2,
  ancient: 0.2,
  more_recent: 0.4,
};

export const ERA_LABEL_TO_KEY = {
  "deep time": "deep_time",
  deep_time: "deep_time",
  prehistory: "prehistory",
  ancient: "ancient",
  "more recent": "more_recent",
  more_recent: "more_recent",
  recent: "more_recent",
};

/** Normalize titles/ids for novelty matching. */
export function normalizeKey(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[—–−]/g, "-")
    .replace(/[''`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Strip markdown emphasis / parenthetical notes from category labels. */
export function cleanLabel(s) {
  return String(s || "")
    .replace(/\*+[^*]*\*+/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Largest-remainder allocation so counts sum to n and respect ~quotas.
 * @param {number} n
 * @param {Record<string, number>} quotas
 * @returns {Record<string, number>}
 */
export function allocateEraCounts(n, quotas = DEFAULT_ERA_QUOTAS) {
  const keys = ERA_KEYS.filter((k) => quotas[k] != null);
  const raw = keys.map((k) => ({ key: k, exact: n * quotas[k] }));
  const floors = raw.map((r) => ({
    key: r.key,
    count: Math.floor(r.exact),
    frac: r.exact - Math.floor(r.exact),
  }));
  let assigned = floors.reduce((s, r) => s + r.count, 0);
  let left = n - assigned;
  floors.sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < floors.length && left > 0; i++) {
    floors[i].count += 1;
    left -= 1;
  }
  const out = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  for (const r of floors) out[r.key] = r.count;
  return out;
}

export function eraKeyFromLabel(label) {
  const k = ERA_LABEL_TO_KEY[String(label || "").trim().toLowerCase()];
  return k || null;
}

/**
 * Build a compact SeenIndex lookup from seen-events.json shape.
 * @param {{ events?: object[], titles?: string[], ids?: string[] }} seen
 */
export function buildSeenLookup(seen) {
  const ids = new Set();
  const titles = new Set();
  const aliases = new Set();

  for (const id of seen.ids || []) {
    const n = normalizeKey(id);
    if (n) ids.add(n);
  }
  for (const t of seen.titles || []) {
    const n = normalizeKey(t);
    if (n) titles.add(n);
  }
  for (const e of seen.events || []) {
    if (e.id) ids.add(normalizeKey(e.id));
    if (e.title) titles.add(normalizeKey(e.title));
    for (const a of e.aliases || []) {
      const n = normalizeKey(a);
      if (n) aliases.add(n);
    }
  }
  return { ids, titles, aliases };
}

/**
 * Merge vetted / blocked rows into a novelty lookup (by id + normalized title).
 * @param {{ ids: Set<string>, titles: Set<string>, aliases: Set<string> }} lookup
 * @param {Array<{ eventId?: string, id?: string, title?: string }>} rows
 */
export function mergeBlockedIntoLookup(lookup, rows) {
  for (const row of rows || []) {
    const id = row.eventId || row.id;
    if (id) {
      const n = normalizeKey(id);
      if (n) lookup.ids.add(n);
    }
    if (row.title) {
      const n = normalizeKey(row.title);
      if (n) lookup.titles.add(n);
    }
  }
  return lookup;
}

/**
 * @param {{ id?: string, title?: string, aliases?: string[], prompt?: string }} cand
 * @param {{ ids: Set<string>, titles: Set<string>, aliases: Set<string> }} lookup
 */
export function noveltyHit(cand, lookup) {
  const checks = [];
  if (cand.id) checks.push(["id", normalizeKey(cand.id)]);
  if (cand.title) checks.push(["title", normalizeKey(cand.title)]);
  for (const a of cand.aliases || []) checks.push(["alias", normalizeKey(a)]);

  for (const [kind, key] of checks) {
    if (!key) continue;
    if (lookup.ids.has(key)) return { hit: true, kind, key, via: "id" };
    if (lookup.titles.has(key)) return { hit: true, kind, key, via: "title" };
    if (lookup.aliases.has(key)) return { hit: true, kind, key, via: "alias" };
  }

  const titleKey = normalizeKey(cand.title || "");
  if (titleKey.length >= 12) {
    for (const t of lookup.titles) {
      if (t.length < 12) continue;
      if (t.includes(titleKey) || titleKey.includes(t)) {
        return { hit: true, kind: "title", key: titleKey, via: "containment", other: t };
      }
    }
  }
  return { hit: false };
}

/** Prompt style lint for taste rules we can check mechanically. */
export function lintPrompt(prompt) {
  const issues = [];
  const p = String(prompt || "");
  if (/[—]/.test(p)) issues.push("em_dash");
  if (/\bfirst invented\b/i.test(p)) issues.push("first_invented");
  if (/\bclearly\b/i.test(p)) issues.push("clearly");
  if (/centuries before\b/i.test(p)) issues.push("date_compare");
  if (/,\s*as the earliest\b/i.test(p)) issues.push("as_the_earliest_tail");
  return issues;
}

/**
 * Sample avoid titles for the model call (token budget), full filter still post-hoc.
 * @param {{ events?: object[], titles?: string[] }} seen
 * @param {number} limit
 * @param {string[]} [extraTitles]
 */
export function sampleAvoidList(seen, limit = 120, extraTitles = []) {
  const items = [];
  for (const t of extraTitles || []) {
    if (t) items.push(t);
  }
  for (const e of seen.events || []) {
    const title = e.title || e.id;
    if (title) items.push(title);
  }
  if (!items.length) {
    for (const t of seen.titles || []) items.push(t);
  }
  const uniq = [];
  const seenN = new Set();
  for (const t of items) {
    const n = normalizeKey(t);
    if (!n || seenN.has(n)) continue;
    seenN.add(n);
    uniq.push(t);
  }
  if (uniq.length <= limit) return uniq;
  const head = Math.floor(limit * 0.35);
  const tail = limit - head;
  return [...uniq.slice(0, head), ...uniq.slice(-tail)];
}

/**
 * Compact system+user messages from taste pack (token-efficient).
 */
export function buildModelMessages({ tastePack, eraCounts, avoidTitles, n }) {
  const eraLines = ERA_KEYS.map(
    (k) => `- ${tastePack.eraLabels?.[k] || k}: ${eraCounts[k] || 0}`
  ).join("\n");

  const banRules = (tastePack.bans || []).map(
    (b) => `- [${b.id}] ${b.rule || b.id}`
  );

  const system = [
    "You generate novel HistoTap history-game event candidates.",
    `North star: ${tastePack.northStar}`,
    "",
    "Rubric (in order):",
    ...(tastePack.rubric || []).map((r) => `- ${r}`),
    "",
    "Prompt rules:",
    ...(tastePack.promptRules || []).map((r) => `- ${r}`),
    "",
    "Hard yes (prefer):",
    ...(tastePack.hardYes || []).map((r) => `- ${r}`),
    "",
    "Hard no (skip):",
    ...(tastePack.hardNo || []).map((r) => `- ${r}`),
    "",
    ...(banRules.length
      ? ["Structured bans (from taste pack):", ...banRules, ""]
      : []),
    "Locked prompt molds (imitate style for NEW events; do not near-dupe):",
    ...(tastePack.lockedPromptExemplars || []).map((r) => `- ${r}`),
    "",
    `Year ranges: ${tastePack.yearRangeGuidance || ""}`,
    "",
    "Return ONLY valid JSON: { \"candidates\": [ ... ] } with exactly the requested counts.",
    "Each candidate: id, era, title, year{amount,unit,label}, prompt, theme, why; optional yearRange{minAmount,maxAmount,unit,label}.",
    "year.unit must be one of CE, BCE, kya, mya, bya.",
    "era must be exactly one of: Deep time, Prehistory, Ancient, More recent.",
  ].join("\n");

  const user = [
    `Generate exactly ${n} novel candidates.`,
    "Era quotas for this batch:",
    eraLines,
    "",
    "Avoid near-duplicates of these already-seen titles/ids (not exhaustive; still invent new events):",
    ...avoidTitles.map((t) => `- ${t}`),
    "",
    "Great exemplars to imitate (mold only):",
    ...((tastePack.exemplars && tastePack.exemplars.great) || []).map((t) => `- ${t}`),
  ].join("\n");

  return { system, user };
}

/**
 * Curated lessons distilled from phone-rater rounds (rules, not raw note dumps).
 * Merged whenever feedback is applied so generators keep stable guidance.
 */
export const CURATED_RATER_LESSONS = {
  promptRules: [
    "Drop trailing significance clauses that are filler or awkward (e.g. Magellan ‘proving Earth could be sailed around’, dog ‘earliest lasting human–animal partnership’); keep wording plain and natural.",
    "Emphasize the milestone itself with words like ‘first’ when apt (e.g. ‘When did Faraday first demonstrate electromagnetic induction?’).",
    "Prefer concrete familiar nouns (say ‘coal deposits’, not ‘coal seams that later fueled the Industrial Revolution’).",
    "Avoid trailing ‘, creating…’ / ‘, proving…’ / ‘, the principle behind…’ filler tails unless they add a necessary definition.",
  ],
  hardNo: [
    "Do not frame big transitions via obscure proxies (e.g. first spore fossils on continents) — use the recognizable milestone (e.g. evolution of ferns / plants colonize land via a familiar landmark).",
  ],
  weakFraming: [
    "Augustus / Roman principate: event is fine; rewrite the prompt — drop vague ‘lasting imperial monarchy’ filler; cue the principate milestone plainly.",
  ],
};

/**
 * Distill rater feedback into rule strings (not a raw note dump).
 * Always includes CURATED_RATER_LESSONS; per-row notes become short avoid/guidance rules.
 * @param {Array<{ choice?: string, note?: string|null, title?: string, prompt?: string, eventId?: string }>} rows
 */
export function distillFeedbackRules(rows) {
  /** @type {string[]} */
  const badEventRules = [...CURATED_RATER_LESSONS.hardNo];
  /** @type {string[]} */
  const badPromptRules = [...CURATED_RATER_LESSONS.promptRules];
  /** @type {string[]} */
  const weakFraming = [...CURATED_RATER_LESSONS.weakFraming];
  /** @type {string[]} */
  const goodTitles = [];
  /** @type {string[]} */
  const goodPrompts = [];
  const seenEvent = new Set(badEventRules.map((r) => normalizeKey(r)));
  const seenPrompt = new Set(badPromptRules.map((r) => normalizeKey(r)));

  for (const row of rows || []) {
    const choice = String(row.choice || "");
    const note = String(row.note || "")
      .replace(/\s+/g, " ")
      .trim();
    const title = String(row.title || "").trim();
    const prompt = String(row.prompt || "").trim();
    const eventId = String(row.eventId || row.id || "");

    if (choice === "good") {
      if (title) goodTitles.push(title);
      // Prefer short clean molds; skip prompts that still carry filler tails we now ban.
      if (prompt && !/,\s*(creating|proving|the principle behind|founding|turning|making|collapsing)\b/i.test(prompt)) {
        goodPrompts.push(prompt);
      } else if (title && /potato|andes/i.test(title)) {
        goodPrompts.push("When was the potato first domesticated in the Andes?");
      } else if (title && /cleisthenes/i.test(title)) {
        goodPrompts.push(
          "When did Cleisthenes reorganize Athens into a democratic citizen state?"
        );
      } else if (title && /container/i.test(title)) {
        goodPrompts.push(
          "When did container shipping standardize cargo handling worldwide?"
        );
      } else if (title && /gps/i.test(title)) {
        goodPrompts.push("When did precise GPS become available for civilian use?");
      }
      continue;
    }

    if (choice === "bad_event") {
      let rule = "";
      if (/spore/i.test(title) || /spore/i.test(note) || /gen_land_plant_spores/.test(eventId)) {
        rule =
          "Skip ‘first spore fossils’ style proxies — prefer a recognizable plant milestone (e.g. evolution of ferns / plants colonize land).";
      } else if (note) {
        rule = summarizeNoteAsRule(note, "event");
      } else if (title) {
        rule = `Avoid near-duplicates or the same framing as “${title}”.`;
      }
      const key = normalizeKey(rule);
      if (rule && key && !seenEvent.has(key)) {
        seenEvent.add(key);
        badEventRules.push(rule);
      }
      continue;
    }

    if (choice === "bad_prompt") {
      let rule = "";
      if (/carboniferous|coal/i.test(title) || /cold deposits|coal deposits|coal seams/i.test(note)) {
        rule =
          "For Carboniferous coal forests, prefer ‘coal deposits’ — not ‘coal seams that later fueled the Industrial Revolution’.";
      } else if (/dog/i.test(title) || /human.?animal partnership|earliest lasting/i.test(note)) {
        rule =
          "Dog domestication: keep ‘first domesticated from wolves’; drop awkward ‘earliest lasting human–animal partnership’ tails.";
      } else if (/magellan|circumnavigation/i.test(title) || /sailed around|proving Earth/i.test(note)) {
        rule =
          "Circumnavigation prompts: stop at the first circumnavigation milestone — no ‘proving Earth could be sailed around’ filler.";
      } else if (/faraday|induction/i.test(title) || /first demonstrate/i.test(note)) {
        rule =
          "Faraday induction: prefer ‘When did Faraday first demonstrate electromagnetic induction?’ — lead with the milestone, not a long ‘principle behind…’ tail.";
      } else if (/augustus|principate/i.test(title)) {
        rule =
          "Augustus principate: rewrite the prompt (event is fine) — plain principate milestone, no vague ‘lasting imperial monarchy’ filler.";
        weakFraming.push(rule);
      } else if (note) {
        rule = summarizeNoteAsRule(note, "prompt");
      } else if (title) {
        rule = `Rewrite the prompt for “${title}” — plain milestone wording; no filler significance clause.`;
      }
      const key = normalizeKey(rule);
      if (rule && key && !seenPrompt.has(key)) {
        seenPrompt.add(key);
        badPromptRules.push(rule);
      }
    }
  }

  return {
    badEventRules: uniquePreserve(badEventRules).slice(0, 24),
    badPromptRules: uniquePreserve(badPromptRules).slice(0, 24),
    weakFraming: uniquePreserve(weakFraming).slice(0, 16),
    goodTitles: uniquePreserve(goodTitles).slice(-20),
    goodPrompts: uniquePreserve(goodPrompts).slice(-12),
  };
}

/**
 * @param {string} note
 * @param {'event'|'prompt'} kind
 */
function summarizeNoteAsRule(note, kind) {
  let rule = note.replace(/^[-*•]\s*/, "");
  // Collapse voice-typos / run-ons into a short rule when we can; else take first sentence.
  const first = rule.split(/(?<=[.!?])\s+/)[0] || rule;
  rule = first.slice(0, 180).trim();
  if (!/^[A-Z]/.test(rule)) rule = rule.charAt(0).toUpperCase() + rule.slice(1);
  if (!/[.!?]$/.test(rule)) rule += ".";
  return kind === "event" ? `Avoid: ${rule}` : `Prompt guidance: ${rule}`;
}

/**
 * Apply distilled rater feedback onto a taste pack (returns a shallow-cloned pack).
 * @param {object} tastePack
 * @param {Array<object>} feedbackRows
 */
export function applyRaterFeedbackToTastePack(tastePack, feedbackRows) {
  const distilled = distillFeedbackRules(feedbackRows);
  const pack = {
    ...tastePack,
    hardNo: [...(tastePack.hardNo || [])],
    promptRules: [...(tastePack.promptRules || [])],
    weakFraming: [...(tastePack.weakFraming || [])],
    lockedPromptExemplars: [...(tastePack.lockedPromptExemplars || [])],
    exemplars: {
      ...(tastePack.exemplars || {}),
      great: [...((tastePack.exemplars && tastePack.exemplars.great) || [])],
      lockedLikes: [...((tastePack.exemplars && tastePack.exemplars.lockedLikes) || [])],
    },
    raterFeedback: distilled,
  };

  for (const rule of distilled.badEventRules) {
    if (!pack.hardNo.includes(rule)) pack.hardNo.push(rule);
  }
  for (const rule of distilled.badPromptRules) {
    if (!pack.promptRules.includes(rule)) pack.promptRules.push(rule);
  }
  for (const rule of distilled.weakFraming || []) {
    if (!pack.weakFraming.includes(rule)) pack.weakFraming.push(rule);
  }
  for (const title of distilled.goodTitles) {
    if (!pack.exemplars.great.includes(title)) pack.exemplars.great.push(title);
  }
  for (const prompt of distilled.goodPrompts) {
    if (!pack.lockedPromptExemplars.includes(prompt)) {
      pack.lockedPromptExemplars.push(prompt);
    }
  }

  pack.hardNo = pack.hardNo.slice(0, 48);
  pack.promptRules = pack.promptRules.slice(0, 36);
  pack.weakFraming = pack.weakFraming.slice(0, 28);
  pack.exemplars.great = pack.exemplars.great.slice(0, 28);
  pack.lockedPromptExemplars = pack.lockedPromptExemplars.slice(0, 20);
  return pack;
}

/** @param {string[]} items */
function uniquePreserve(items) {
  const out = [];
  const seen = new Set();
  for (const item of items) {
    const key = normalizeKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function normalizeCandidate(c, i) {
  const eraLabel = c.era || c.eraLabel || "";
  const year = c.year || c.when || {};
  const yearRange = c.yearRange || c.range || null;
  const id =
    c.id ||
    `gen_${String(c.title || "event")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 48)}`;
  const out = {
    id,
    era: eraLabel,
    title: c.title || c.event || `Candidate ${i + 1}`,
    year: {
      amount: year.amount ?? year.value ?? null,
      unit: year.unit || "CE",
      label: year.label || null,
    },
    prompt: c.prompt || c.question || "",
    theme: c.theme || c.type || null,
    why: c.why || c.significance || null,
  };
  if (!out.year.label && out.year.amount != null) {
    out.year.label = `${out.year.amount} ${out.year.unit}`;
  }
  if (yearRange && (yearRange.minAmount != null || yearRange.from != null)) {
    const minAmount = yearRange.minAmount ?? yearRange.from?.amount;
    const maxAmount = yearRange.maxAmount ?? yearRange.to?.amount;
    const unit = yearRange.unit || yearRange.from?.unit || out.year.unit;
    out.yearRange = {
      minAmount,
      maxAmount,
      unit,
      label:
        yearRange.label ||
        (minAmount != null && maxAmount != null
          ? `${minAmount}–${maxAmount} ${unit}`
          : null),
    };
  }
  return out;
}

export function selectCandidates({ raw, n, eraCounts, lookup, tastePack, allowLint }) {
  const rejected = [];
  const buckets = Object.fromEntries(ERA_KEYS.map((k) => [k, []]));
  const overflow = [];
  const batchTitles = new Set();
  const batchIds = new Set();
  const live = {
    ids: new Set(lookup.ids),
    titles: new Set(lookup.titles),
    aliases: new Set(lookup.aliases),
  };

  for (const [i, item] of raw.entries()) {
    const c = normalizeCandidate(item, i);
    const eraKey = eraKeyFromLabel(c.era);
    if (!eraKey) {
      rejected.push({ id: c.id, title: c.title, reason: "bad_era", era: c.era });
      continue;
    }
    c.era = tastePack.eraLabels?.[eraKey] || c.era;
    c.eraKey = eraKey;

    if (!c.prompt || !c.title) {
      rejected.push({ id: c.id, title: c.title, reason: "missing_fields" });
      continue;
    }

    const lint = lintPrompt(c.prompt);
    c.lint = lint;
    if (lint.length && !allowLint) {
      rejected.push({ id: c.id, title: c.title, reason: "lint", lint });
      continue;
    }

    const hit = noveltyHit(c, live);
    if (hit.hit) {
      rejected.push({ id: c.id, title: c.title, reason: "seen", detail: hit });
      continue;
    }

    const tKey = normalizeKey(c.title);
    const iKey = normalizeKey(c.id);
    if ((tKey && batchTitles.has(tKey)) || (iKey && batchIds.has(iKey))) {
      rejected.push({ id: c.id, title: c.title, reason: "batch_dupe" });
      continue;
    }

    if (tKey) batchTitles.add(tKey);
    if (iKey) batchIds.add(iKey);
    if (tKey) live.titles.add(tKey);
    if (iKey) live.ids.add(iKey);

    if (buckets[eraKey].length < (eraCounts[eraKey] || 0)) {
      buckets[eraKey].push(c);
    } else {
      overflow.push(c);
    }
  }

  const accepted = [];
  for (const k of ERA_KEYS) {
    accepted.push(...buckets[k]);
  }
  for (const c of overflow) {
    if (accepted.length >= n) {
      rejected.push({ id: c.id, title: c.title, reason: "over_n" });
      continue;
    }
    accepted.push(c);
  }

  while (accepted.length > n) {
    const c = accepted.pop();
    rejected.push({ id: c.id, title: c.title, reason: "trim" });
  }

  const perEra = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  for (const c of accepted) perEra[c.eraKey] = (perEra[c.eraKey] || 0) + 1;

  const cleaned = accepted.map(({ eraKey, ...rest }) => rest);
  return { accepted: cleaned, rejected, perEra };
}

export function parseCandidatesJson(content) {
  let raw = String(content || "").trim();
  if (raw.startsWith("```")) {
    raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.candidates)) return parsed.candidates;
  if (Array.isArray(parsed.events)) return parsed.events;
  throw new Error("Model JSON missing candidates array");
}

export function candidatesToMarkdown(batch) {
  const lines = [
    `# Generated event candidates`,
    "",
    `- Generated: ${batch.generatedAt}`,
    `- Count: ${batch.count}`,
    `- Era quotas: ${JSON.stringify(batch.eraQuotas)}`,
    "",
  ];
  for (const [i, c] of (batch.candidates || []).entries()) {
    lines.push(`## ${i + 1}. ${c.title}`);
    lines.push("");
    lines.push(`- **id:** \`${c.id}\``);
    lines.push(`- **era:** ${c.era}`);
    const y = c.year || {};
    lines.push(`- **year:** ${y.label || `${y.amount} ${y.unit}`}`);
    if (c.yearRange) {
      lines.push(
        `- **yearRange:** ${c.yearRange.label || `${c.yearRange.minAmount}–${c.yearRange.maxAmount} ${c.yearRange.unit}`}`
      );
    }
    if (c.theme) lines.push(`- **theme:** ${c.theme}`);
    if (c.why) lines.push(`- **why:** ${c.why}`);
    lines.push(`- **prompt:** ${c.prompt}`);
    if (c.lint?.length) lines.push(`- **lint:** ${c.lint.join(", ")}`);
    lines.push("");
  }
  return lines.join("\n");
}

export function stampIso() {
  return new Date().toISOString();
}

/** Map generator candidates into the phone rater batch shape. */
export function candidatesToRaterBatch(candidates, meta = {}) {
  const batchId =
    meta.batchId ||
    `event-prompt-rate-${String(meta.generatorBatchId || "live")
      .replace(/^gen-/, "")
      .slice(0, 40)}`;
  return {
    batchId,
    title: meta.title || `Event + prompt rating — ${batchId}`,
    version: 1,
    createdAt: (meta.createdAt || new Date().toISOString()).slice(0, 10),
    source: {
      generator: meta.generator || "worker:/api/rater/generate",
      generatorBatchId: meta.generatorBatchId || null,
      tastePackVersion: meta.tastePackVersion || null,
      generatedAt: meta.generatedAt || stampIso(),
      inputPath: meta.inputPath || null,
    },
    schema: {
      rating: {
        eventId: "string",
        choice: "good | bad_event | bad_prompt",
        note: "optional one-line string",
        ratedAt: "ISO-8601 timestamp",
        batchId: "string",
      },
    },
    ux: {
      good: "Event and prompt are both keepable.",
      bad_event: "Wrong or weak event (prompt may be fine).",
      bad_prompt: "Event idea is fine; rewrite the prompt.",
    },
    events: (candidates || []).map((c) => ({
      eventId: c.id || c.eventId,
      era: c.era || null,
      title: c.title,
      yearLabel: c.year?.label || c.yearLabel || null,
      yearRangeLabel: c.yearRange?.label || c.yearRangeLabel || null,
      prompt: c.prompt || "",
      theme: c.theme || null,
      why: c.why || null,
      year: c.year || null,
      yearRange: c.yearRange || null,
    })),
  };
}
