/**
 * Server-side event+prompt generation for the phone rater.
 * Uses the same taste-pack / novelty helpers as scripts/generate-events.mjs.
 */

import {
  allocateEraCounts,
  applyRaterFeedbackToTastePack,
  buildModelMessages,
  buildSeenLookup,
  candidatesToRaterBatch,
  mergeBlockedIntoLookup,
  parseCandidatesJson,
  sampleAvoidList,
  selectCandidates,
  stampIso,
} from "../scripts/lib/eventGeneratorCore.mjs";

/**
 * @param {{
 *   tastePack: object,
 *   seen: object,
 *   feedbackRows: Array<object>,
 *   vettedRows: Array<{ eventId?: string, title?: string }>,
 *   openaiKey: string,
 *   model?: string,
 *   n?: number,
 * }} opts
 */
export async function generateRaterBatch(opts) {
  const n = Math.min(20, Math.max(1, Math.floor(Number(opts.n) || 10)));
  const model = opts.model || "gpt-4o-mini";
  const tastePack = applyRaterFeedbackToTastePack(opts.tastePack, opts.feedbackRows || []);
  const lookup = buildSeenLookup(opts.seen || {});
  mergeBlockedIntoLookup(lookup, opts.vettedRows || []);

  const vettedTitles = (opts.vettedRows || [])
    .map((r) => r.title)
    .filter(Boolean);
  const goodFeedbackTitles = (opts.feedbackRows || [])
    .filter((r) => r.choice === "good" && r.title)
    .map((r) => r.title);

  const eraCounts = allocateEraCounts(n, tastePack.eraQuotas);
  // Ask the model for extras so novelty / lint filters can still fill n.
  const requestN = Math.min(24, Math.max(n + 4, Math.ceil(n * 1.5)));
  const requestEraCounts = allocateEraCounts(requestN, tastePack.eraQuotas);
  const avoidTitles = sampleAvoidList(opts.seen || {}, 120, [
    ...vettedTitles,
    ...goodFeedbackTitles,
  ]);

  const { system, user } = buildModelMessages({
    tastePack,
    eraCounts: requestEraCounts,
    avoidTitles,
    n: requestN,
  });

  const raw = await callOpenAI({
    system,
    user,
    model,
    n: requestN,
    apiKey: opts.openaiKey,
  });

  const { accepted, rejected, perEra } = selectCandidates({
    raw,
    n,
    eraCounts,
    lookup,
    tastePack,
    allowLint: false,
  });

  if (!accepted.length) {
    const err = new Error(
      `Generator produced 0 usable candidates after filters (${rejected.length} rejected).`
    );
    err.code = "empty_batch";
    err.rejected = rejected.slice(0, 12);
    throw err;
  }

  const generatorBatchId = `gen-live-${stampIso().replace(/[-:TZ.]/g, "").slice(0, 14)}`;
  const batch = candidatesToRaterBatch(accepted, {
    batchId: `event-prompt-rate-${generatorBatchId.replace(/^gen-/, "")}`,
    generatorBatchId,
    tastePackVersion: tastePack.version || null,
    generatedAt: stampIso(),
    generator: "worker:/api/rater/generate",
  });

  return {
    batch,
    meta: {
      requested: n,
      returned: accepted.length,
      rejected: rejected.length,
      perEra,
      model,
      feedbackApplied: {
        badEventRules: tastePack.raterFeedback?.badEventRules?.length || 0,
        badPromptRules: tastePack.raterFeedback?.badPromptRules?.length || 0,
        goodTitles: tastePack.raterFeedback?.goodTitles?.length || 0,
      },
      vettedBlocked: (opts.vettedRows || []).length,
    },
  };
}

async function callOpenAI({ system, user, model, n, apiKey }) {
  const body = {
    model,
    temperature: 0.85,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      {
        role: "user",
        content:
          user +
          `\n\nRespond with JSON only: {"candidates":[...]} with exactly ${n} items.`,
      },
    ],
  };
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(`OpenAI ${res.status}: ${text.slice(0, 500)}`);
    err.code = "openai_error";
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || "";
  return parseCandidatesJson(content);
}
