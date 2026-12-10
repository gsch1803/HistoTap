import fs from "fs";

const ae = JSON.parse(fs.readFileSync("data/approvedEvents.json", "utf8"));
ae.count = ae.events.length;

function syncAnswerDate(answer, date) {
  if (!date) return answer || {};
  const next = { ...(answer || {}) };
  if (date.amount != null) next.amount = date.amount;
  if (date.unit) {
    const u = String(date.unit);
    if (u === "AD") {
      next.unit = "CE";
      next.era = "CE";
    } else if (u === "BC") {
      next.unit = "BCE";
      next.era = "BCE";
    } else next.unit = u;
  }
  if (date.label != null) next.label = date.label;
  return next;
}

const tRow = ae.events.find((e) => e.id === "tutorial-WWII");
let prompt =
  "Date the end of WWII, marked by the Japanese signing of the Instrument of Surrender.";
if (tRow?.prompt) {
  const p = String(tRow.prompt).trim();
  prompt = /\.$/.test(p) ? p : `${p}.`;
}

const tutorialProps = {
  id: "tutorial-WWII",
  event: prompt,
  hint: "",
  answer: syncAnswerDate(
    { amount: 1945, unit: "CE", label: "1945AD", era: "CE" },
    tRow?.date
  ),
  timelineResolutionYears: Number(tRow?.timelineResolutionYears) || 1,
  era: "recent",
  difficulty: "easy",
  type: "war",
  region: "Global",
  emoji: "🕊️",
  story:
    "On 2 September 1945, Japanese representatives signed the Instrument of Surrender aboard the USS Missouri in Tokyo Bay, formally ending the Second World War. The ceremony closed six years of global conflict and opened the postwar order under Allied occupation and the United Nations.",
  source: {
    title: "Japanese Instrument of Surrender — Wikipedia",
    url: "https://en.wikipedia.org/wiki/Japanese_Instrument_of_Surrender",
  },
  status: "verified",
  image: {
    src: "media/events/evt-wwii-end.jpg",
    alt: prompt,
    credit: "Wikipedia — Surrender of Japan aboard USS Missouri",
  },
  importance: 5,
  popularity: 5,
  phrasing: "tutorial",
  productionTitle: tRow?.event || "WWII Ending",
  pool: "tutorial",
};

const byId = new Map(ae.events.map((e) => [e.id, e]));
for (const file of ["data/events.json", "data/production-events.json"]) {
  const arr = JSON.parse(fs.readFileSync(file, "utf8"));
  const i = arr.findIndex((e) => e.id === "tutorial-WWII");
  if (i >= 0) arr[i] = { ...arr[i], ...tutorialProps };
  else arr.push({ ...tutorialProps });
  for (const e of arr) {
    const a = byId.get(e.id);
    if (!a) continue;
    const years = Number(a.timelineResolutionYears);
    if (Number.isFinite(years) && years > 0) e.timelineResolutionYears = years;
    if (a.date) e.answer = syncAnswerDate(e.answer, a.date);
  }
  fs.writeFileSync(file, JSON.stringify(arr, null, 2) + "\n");
  console.log(file, "tutorial ok", arr.some((e) => e.id === "tutorial-WWII"));
}
fs.writeFileSync("data/approvedEvents.json", JSON.stringify(ae, null, 2) + "\n");
console.log(tutorialProps.answer, tutorialProps.timelineResolutionYears);
