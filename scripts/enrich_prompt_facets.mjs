#!/usr/bin/env node
/**
 * Enrich events with taste facets + add high-impact natural-history evolution prompts.
 *
 * Facets:
 *   importance 1–5  (world-historical impact)
 *   popularity 1–5  (household familiarity)
 *   phrasing         how the prompt is framed
 *   region           geography (expanded set)
 */
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const path = join(root, "data/events.json");
const events = JSON.parse(fs.readFileSync(path, "utf8"));

/** @type {Record<string, { importance: number, popularity: number, phrasing: string, region?: string }>} */
const FACETS = {
  "chicxulub-impact": { importance: 5, popularity: 5, phrasing: "catastrophe", region: "Global" },
  "lucy-afarensis": { importance: 3, popularity: 4, phrasing: "discovery", region: "Africa" },
  "toba-eruption": { importance: 4, popularity: 2, phrasing: "catastrophe", region: "Asia" },
  "chauvet-cave": { importance: 3, popularity: 2, phrasing: "cultural_work", region: "Europe" },
  "lascaux-cave": { importance: 3, popularity: 4, phrasing: "cultural_work", region: "Europe" },
  "gobekli-tepe": { importance: 4, popularity: 3, phrasing: "monument", region: "Asia" },
  catalhoyuk: { importance: 3, popularity: 2, phrasing: "founding", region: "Asia" },
  "narmer-palette": { importance: 4, popularity: 2, phrasing: "named_actor", region: "Africa" },
  "great-pyramid-giza": { importance: 5, popularity: 5, phrasing: "monument", region: "Africa" },
  "stonehenge-sarsen": { importance: 3, popularity: 5, phrasing: "monument", region: "Europe" },
  "hammurabi-code": { importance: 4, popularity: 3, phrasing: "decree_reform", region: "Asia" },
  "trojan-war-traditional": { importance: 3, popularity: 4, phrasing: "battle", region: "Europe" },
  "rome-founding": { importance: 5, popularity: 4, phrasing: "founding", region: "Europe" },
  "buddha-parinirvana": { importance: 5, popularity: 3, phrasing: "named_actor", region: "Asia" },
  "caesar-assassination": { importance: 5, popularity: 5, phrasing: "named_actor", region: "Europe" },
  "pompeii-eruption": { importance: 3, popularity: 5, phrasing: "catastrophe", region: "Europe" },
  "edict-of-milan": { importance: 4, popularity: 2, phrasing: "decree_reform", region: "Europe" },
  "fall-western-rome": { importance: 5, popularity: 4, phrasing: "catastrophe", region: "Europe" },
  "justinian-plague": { importance: 4, popularity: 2, phrasing: "catastrophe", region: "Global" },
  "battle-tours": { importance: 3, popularity: 2, phrasing: "battle", region: "Europe" },
  "battle-hastings": { importance: 4, popularity: 4, phrasing: "battle", region: "Europe" },
  "magna-carta": { importance: 5, popularity: 4, phrasing: "decree_reform", region: "Europe" },
  "fall-constantinople": { importance: 5, popularity: 3, phrasing: "battle", region: "Europe" },
  "apollo-11": { importance: 5, popularity: 5, phrasing: "named_actor", region: "Global" },
  "berlin-wall-fall": { importance: 5, popularity: 5, phrasing: "named_actor", region: "Europe" },
  "columbus-1492": { importance: 5, popularity: 5, phrasing: "named_actor", region: "Global" },
  "altamira-cave": { importance: 3, popularity: 3, phrasing: "cultural_work", region: "Europe" },
  "sulawesi-pig-art": { importance: 3, popularity: 1, phrasing: "cultural_work", region: "Asia" },
  "hohle-fels-flute": { importance: 2, popularity: 1, phrasing: "invention", region: "Europe" },
  "cuneiform-uruk": { importance: 5, popularity: 3, phrasing: "invention", region: "Asia" },
  "otzi-death": { importance: 2, popularity: 3, phrasing: "discovery", region: "Europe" },
  "newgrange-passage": { importance: 2, popularity: 2, phrasing: "monument", region: "Europe" },
  "first-olympics": { importance: 3, popularity: 4, phrasing: "founding", region: "Europe" },
  "alexander-dies-babylon": { importance: 5, popularity: 4, phrasing: "named_actor", region: "Asia" },
  "battle-of-marathon": { importance: 4, popularity: 3, phrasing: "battle", region: "Europe" },
  "hijra-mecca-medina": { importance: 5, popularity: 3, phrasing: "named_actor", region: "Asia" },
  "charlemagne-crowned": { importance: 4, popularity: 3, phrasing: "named_actor", region: "Europe" },
  "lindisfarne-raid": { importance: 3, popularity: 3, phrasing: "battle", region: "Europe" },
  "venus-of-willendorf": { importance: 2, popularity: 2, phrasing: "cultural_work", region: "Europe" },
  "gutenberg-bible": { importance: 5, popularity: 4, phrasing: "invention", region: "Europe" },
  "laetoli-footprints": { importance: 4, popularity: 2, phrasing: "natural_origin", region: "Africa" },
  "djoser-step-pyramid": { importance: 4, popularity: 2, phrasing: "monument", region: "Africa" },
  "sargon-of-akkad": { importance: 4, popularity: 2, phrasing: "named_actor", region: "Asia" },
  "ashoka-edicts": { importance: 4, popularity: 2, phrasing: "decree_reform", region: "Asia" },
  "terracotta-army": { importance: 4, popularity: 4, phrasing: "monument", region: "Asia" },
  "baghdad-founded": { importance: 4, popularity: 2, phrasing: "founding", region: "Asia" },
  "hagia-sophia-completed": { importance: 4, popularity: 4, phrasing: "monument", region: "Europe" },
  "fall-of-tenochtitlan": { importance: 5, popularity: 3, phrasing: "battle", region: "North America" },
  "thirty-years-war-start": { importance: 4, popularity: 2, phrasing: "battle", region: "Europe" },
  "meiji-restoration": { importance: 4, popularity: 2, phrasing: "decree_reform", region: "Asia" },
  "wright-first-flight": { importance: 5, popularity: 5, phrasing: "invention", region: "North America" },
  "declaration-independence": { importance: 5, popularity: 5, phrasing: "decree_reform", region: "North America" },
  "tutankhamun-tomb": { importance: 3, popularity: 5, phrasing: "discovery", region: "Africa" },
};

function story(text) {
  return text.trim().replace(/\s+/g, " ");
}

const NEW_EVENTS = [
  {
    id: "cambrian-explosion",
    event:
      "Animal body plans diversify rapidly in the oceans during the Cambrian explosion",
    answer: { amount: 540, unit: "mya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Global",
    importance: 5,
    popularity: 3,
    phrasing: "natural_origin",
    emoji: "🐚",
    story: story(
      `In a geologically short window of the Cambrian, the fossil record fills with trilobites, early arthropods, and other complex animals. The Cambrian explosion marks a pivotal radiation of animal body plans and remains a central puzzle for how evolution produced modern phyla so quickly in the seas.`
    ),
    source: {
      title: "Cambrian explosion — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Cambrian_explosion",
    },
    status: "draft",
  },
  {
    id: "ediacaran-biota",
    event:
      "Strange soft-bodied multicellular organisms of the Ediacaran biota flourish on seafloors before modern animals dominate",
    answer: { amount: 575, unit: "mya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Global",
    importance: 4,
    popularity: 2,
    phrasing: "natural_origin",
    emoji: "🌊",
    story: story(
      `Before Cambrian shelly fossils, Ediacaran assemblages preserve quilted, frond-like, and disc-shaped organisms on ancient seafloors. They document an early experiment in large multicellular life, bridging the gap between microscopic worlds and the later explosion of recognizable animal lineages.`
    ),
    source: {
      title: "Ediacaran biota — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Ediacaran_biota",
    },
    status: "draft",
  },
  {
    id: "great-oxidation-event",
    event:
      "Oxygen from early photosynthesis permanently transforms Earth’s atmosphere in the Great Oxidation Event",
    answer: { amount: 2.4, unit: "bya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Global",
    importance: 5,
    popularity: 2,
    phrasing: "natural_origin",
    emoji: "💨",
    story: story(
      `Cyanobacteria pumping oxygen into air and oceans tipped Earth’s chemistry toward an oxygen-rich atmosphere. The Great Oxidation Event remade climate and chemistry, doomed many anaerobic microbes, and set the stage for later complex life that depends on aerobic metabolism.`
    ),
    source: {
      title: "Great Oxidation Event — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Great_Oxidation_Event",
    },
    status: "draft",
  },
  {
    id: "tiktaalik-tetrapods",
    event:
      "Lobe-finned fishes like Tiktaalik bridge water and land as tetrapods begin their move onto continents",
    answer: { amount: 375, unit: "mya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "North America",
    importance: 5,
    popularity: 3,
    phrasing: "natural_origin",
    emoji: "🐟",
    story: story(
      `Fossils such as Tiktaalik from Arctic Canada show fish with sturdy limb-like fins and necks suited to shallow waters. They illuminate how vertebrates left full-time aquatic life, a transition that opened continents to tetrapods and reshaped ecosystems forever after.`
    ),
    source: {
      title: "Tiktaalik — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Tiktaalik",
    },
    status: "draft",
  },
  {
    id: "first-land-plants",
    event:
      "Early plants colonize land, greening continents and changing soils and atmosphere",
    answer: { amount: 470, unit: "mya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Global",
    importance: 5,
    popularity: 2,
    phrasing: "natural_origin",
    emoji: "🌿",
    story: story(
      `Spores and tiny fossils show that plants moved from freshwater onto land in the Ordovician. That colonization built soils, locked carbon, and created habitats that later animals would invade—one of the most consequential ecological revolutions in Earth history.`
    ),
    source: {
      title: "Evolutionary history of plants — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Evolutionary_history_of_plants",
    },
    status: "draft",
  },
  {
    id: "end-permian-extinction",
    event:
      "The end-Permian mass extinction wipes out most marine species in Earth’s greatest die-off",
    answer: { amount: 252, unit: "mya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Global",
    importance: 5,
    popularity: 3,
    phrasing: "catastrophe",
    emoji: "☠️",
    story: story(
      `Around the Permian–Triassic boundary, oceans and lands lost the majority of species in a catastrophe often linked to Siberian flood basalts and climate upheaval. The end-Permian extinction is the largest known mass dying, resetting ecosystems before dinosaurs and mammals later rose.`
    ),
    source: {
      title: "Permian–Triassic extinction event — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Permian%E2%80%93Triassic_extinction_event",
    },
    status: "draft",
  },
  {
    id: "homo-sapiens-appear",
    event:
      "Anatomically modern Homo sapiens appear in Africa, beginning our species’ deep history",
    answer: { amount: 300, unit: "kya" },
    era: "prehistory",
    difficulty: "medium",
    type: "natural_history",
    region: "Africa",
    importance: 5,
    popularity: 4,
    phrasing: "natural_origin",
    emoji: "🧬",
    story: story(
      `Fossils and genetics place the emergence of anatomically modern humans in Africa hundreds of thousands of years ago. From that origin our species later spread worldwide, meeting other hominins and eventually becoming the sole surviving human lineage on Earth.`
    ),
    source: {
      title: "Homo sapiens — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Homo_sapiens",
    },
    status: "draft",
  },
  {
    id: "out-of-africa-migration",
    event:
      "Modern humans expand out of Africa in a migration that peopled the wider world",
    answer: { amount: 70, unit: "kya" },
    era: "prehistory",
    difficulty: "medium",
    type: "natural_history",
    region: "Africa",
    importance: 5,
    popularity: 3,
    phrasing: "natural_origin",
    emoji: "🧭",
    story: story(
      `Genetic and archaeological evidence points to a major dispersal of Homo sapiens from Africa into Eurasia and beyond. That Out-of-Africa expansion underlies most non-African ancestry today and ranks among the defining demographic events of human prehistory.`
    ),
    source: {
      title: "Recent African origin of modern humans — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Recent_African_origin_of_modern_humans",
    },
    status: "draft",
  },
  {
    id: "eukaryotic-cells",
    event:
      "Complex cells with nuclei—eukaryotes—arise, enabling later animals, plants, and fungi",
    answer: { amount: 1.5, unit: "bya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Global",
    importance: 5,
    popularity: 2,
    phrasing: "natural_origin",
    emoji: "🔬",
    story: story(
      `Somewhere in the Proterozoic, lineages gained nuclei and mitochondria through evolutionary innovation often tied to endosymbiosis. Eukaryotic cells made possible the large multicellular kingdoms we know, a cellular revolution as consequential as any later fossil landmark.`
    ),
    source: {
      title: "Eukaryote — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Eukaryote",
    },
    status: "draft",
  },
  {
    id: "arthropods-on-land",
    event:
      "Arthropods become among the first animals to live permanently on land",
    answer: { amount: 425, unit: "mya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Global",
    importance: 4,
    popularity: 2,
    phrasing: "natural_origin",
    emoji: "🦂",
    story: story(
      `Trackways and fossils show millipede-like arthropods colonizing land in the Silurian–Devonians. As some of the earliest terrestrial animals, they opened food webs on continents long before vertebrates followed, reshaping soils and ecosystems above the waterline.`
    ),
    source: {
      title: "Timeline of the evolutionary history of life — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Timeline_of_the_evolutionary_history_of_life",
    },
    status: "draft",
  },
];

const byId = new Map(events.map((e) => [e.id, e]));
for (const e of events) {
  const f = FACETS[e.id];
  if (!f) {
    console.warn("No facets for", e.id);
    e.importance = e.importance ?? 3;
    e.popularity = e.popularity ?? 3;
    e.phrasing = e.phrasing ?? "named_actor";
    continue;
  }
  e.importance = f.importance;
  e.popularity = f.popularity;
  e.phrasing = f.phrasing;
  if (f.region) e.region = f.region;
}

for (const e of NEW_EVENTS) {
  if (byId.has(e.id)) throw new Error(`dup ${e.id}`);
  events.push(e);
  byId.set(e.id, e);
}

fs.writeFileSync(path, JSON.stringify(events, null, 2) + "\n");
const counts = { easy: 0, medium: 0, hard: 0 };
for (const e of events) counts[e.difficulty]++;
console.log("events", events.length, counts);
console.log(
  "natural_history",
  events.filter((e) => e.type === "natural_history").map((e) => e.id)
);
