#!/usr/bin/env node
/**
 * Expand events.json to 20 easy / 10 medium / 20 hard (era-balanced).
 * Keeps existing entries; appends new drafts without local images.
 */
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const path = join(root, "data/events.json");
const existing = JSON.parse(fs.readFileSync(path, "utf8"));

function story(text) {
  const s = text.trim().replace(/\s+/g, " ");
  const n = s.split(/\s+/).filter(Boolean).length;
  if (n < 40 || n > 60) {
    console.warn(`story words=${n}: ${s.slice(0, 48)}…`);
  }
  return s;
}

const added = [
  // EASY prehistory (+3)
  {
    id: "altamira-cave",
    event:
      "Painters cover the ceiling of Altamira Cave in northern Spain with vivid polychrome bison",
    answer: { amount: 15, unit: "kya" },
    era: "prehistory",
    difficulty: "easy",
    type: "culture",
    region: "Europe",
    emoji: "🦬",
    story: story(
      `In Cantabria, a landowner’s daughter looking up in a low cave chamber spotted herds of painted bison on the ceiling. Long dismissed as forgeries, the Altamira paintings became a landmark of Magdalenian cave art after scientific acceptance, showing Ice Age artists working with charcoal and mineral pigments deep underground.`
    ),
    source: {
      title: "Cave of Altamira — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Cave_of_Altamira",
    },
    status: "draft",
  },
  {
    id: "sulawesi-pig-art",
    event:
      "Artists on Sulawesi paint a life-size warty pig in a limestone cave, among the earliest known figurative images",
    answer: { amount: 45, unit: "kya" },
    era: "prehistory",
    difficulty: "easy",
    type: "culture",
    region: "Asia",
    emoji: "🎨",
    story: story(
      `In the limestone karsts of South Sulawesi, researchers dated a painted warty pig using uranium-series tests on overlying mineral skins. The image pushed back the timeline for figurative cave art in Island Southeast Asia, showing that storytelling animals on rock walls were not only a European Ice Age invention.`
    ),
    source: {
      title: "Cave painting — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Cave_painting",
    },
    status: "draft",
  },
  {
    id: "hohle-fels-flute",
    event:
      "A flute carved from griffon vulture bone is made in the caves of the Swabian Jura",
    answer: { amount: 40, unit: "kya" },
    era: "prehistory",
    difficulty: "easy",
    type: "culture",
    region: "Europe",
    emoji: "🎵",
    story: story(
      `Excavators at Hohle Fels in southwestern Germany recovered a slender bird-bone flute with carefully cut finger holes from an Aurignacian layer. Together with nearby ivory figurines, it is among the clearest early evidence that Upper Paleolithic people made musical instruments and shared songs in Ice Age Europe.`
    ),
    source: {
      title: "Paleolithic flute — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Paleolithic_flute",
    },
    status: "draft",
  },

  // EASY ancient_early (+3)
  {
    id: "cuneiform-uruk",
    event:
      "Accountants in the city of Uruk press the first proto-cuneiform signs into clay tablets",
    answer: { amount: 3200, unit: "BCE" },
    era: "ancient_early",
    difficulty: "easy",
    type: "science_tech",
    region: "Asia",
    emoji: "📜",
    story: story(
      `In southern Mesopotamia, temple bureaucrats needed a way to track grain, animals, and labor. They began impressing stylized signs into wet clay, creating proto-cuneiform bookkeeping that evolved into the wedge-shaped script of Sumer. Those early tablets mark one of history’s great leaps: writing as an everyday administrative tool.`
    ),
    source: {
      title: "Cuneiform — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Cuneiform",
    },
    status: "draft",
  },
  {
    id: "otzi-death",
    event:
      "A Copper Age traveler later nicknamed Ötzi dies high in the Ötztal Alps and is freeze-dried in ice",
    answer: { amount: 3300, unit: "BCE" },
    era: "ancient_early",
    difficulty: "easy",
    type: "natural_history",
    region: "Europe",
    emoji: "🧊",
    story: story(
      `Hikers in nineteen ninety-one found a human body melting from a glacier on the Austrian–Italian border. Forensic work showed the man lived in the Copper Age, carried a copper axe and a quiver, and died from an arrow wound before cold and ice preserved his clothing, tools, and tattoos for modern science.`
    ),
    source: {
      title: "Ötzi — Wikipedia",
      url: "https://en.wikipedia.org/wiki/%C3%96tzi",
    },
    status: "draft",
  },
  {
    id: "newgrange-passage",
    event:
      "Builders in Ireland finish the great passage tomb at Newgrange, aligned to the winter solstice sunrise",
    answer: { amount: 3200, unit: "BCE" },
    era: "ancient_early",
    difficulty: "easy",
    type: "culture",
    region: "Europe",
    emoji: "☀️",
    story: story(
      `Above the Boyne River, Neolithic communities raised a round cairn with a long stone passage and a carved kerb. Each winter solstice, sunlight briefly lights the inner chamber—an engineered spectacle that makes Newgrange one of Europe’s most famous prehistoric monuments and a rival in age to early Egyptian stone building.`
    ),
    source: {
      title: "Newgrange — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Newgrange",
    },
    status: "draft",
  },

  // EASY ancient_late (+3)
  {
    id: "first-olympics",
    event:
      "Athletes gather at Olympia for the first recorded Olympic Games in ancient Greece",
    answer: { amount: 776, unit: "BCE" },
    era: "ancient_late",
    difficulty: "easy",
    type: "culture",
    region: "Europe",
    emoji: "🏅",
    story: story(
      `Greek tradition dates the first Olympiad to a footrace won at the sanctuary of Zeus at Olympia. The games became a pan-Hellenic festival of sport and religion, pausing wars under a sacred truce and giving later historians a shared chronological framework of numbered Olympiads across the classical world.`
    ),
    source: {
      title: "Ancient Olympic Games — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Ancient_Olympic_Games",
    },
    status: "draft",
  },
  {
    id: "alexander-dies-babylon",
    event:
      "Alexander the Great dies in Babylon after forging a short-lived empire from Greece to the Indus",
    answer: { amount: 323, unit: "BCE" },
    era: "ancient_late",
    difficulty: "easy",
    type: "politics",
    region: "Asia",
    emoji: "⚔️",
    story: story(
      `After campaigns that toppled the Achaemenid Persians and reached the Indus, Alexander fell ill in Babylon and died in his early thirties. His generals carved the conquests into Hellenistic kingdoms, spreading Greek cities, coinage, and culture across Egypt and western Asia in the centuries that followed his death.`
    ),
    source: {
      title: "Alexander the Great — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Alexander_the_Great",
    },
    status: "draft",
  },
  {
    id: "battle-of-marathon",
    event:
      "Athenian hoplites defeat a Persian landing force on the plain of Marathon",
    answer: { amount: 490, unit: "BCE" },
    era: "ancient_late",
    difficulty: "easy",
    type: "war",
    region: "Europe",
    emoji: "🛡️",
    story: story(
      `During Darius the First’s punitive expedition against Greece, Persian troops landed near Marathon. Athenian and Plataean hoplites charged the beachhead and won a famous victory later embroidered with legends of a long-distance runner. The battle became a founding story of classical Athens and resistance to Achaemenid power.`
    ),
    source: {
      title: "Battle of Marathon — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Battle_of_Marathon",
    },
    status: "draft",
  },

  // EASY postclassical_early (+3)
  {
    id: "hijra-mecca-medina",
    event:
      "Muhammad and his followers migrate from Mecca to Yathrib, later called Medina, in the Hijra",
    answer: { amount: 622, unit: "CE" },
    era: "postclassical_early",
    difficulty: "easy",
    type: "religion",
    region: "Asia",
    emoji: "🌙",
    story: story(
      `Facing persecution in Mecca, Muhammad accepted an invitation to arbitrate among clans of Yathrib. The migration—the Hijra—became year one of the Islamic calendar. In Medina the community organized as a polity as well as a faith, reshaping Arabia and, soon after, a wider world through conquest and conversion.`
    ),
    source: {
      title: "Hijrah — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Hijrah",
    },
    status: "draft",
  },
  {
    id: "charlemagne-crowned",
    event:
      "Pope Leo III crowns Charlemagne emperor in Rome on Christmas Day",
    answer: { amount: 800, unit: "CE" },
    era: "postclassical_early",
    difficulty: "easy",
    type: "politics",
    region: "Europe",
    emoji: "👑",
    story: story(
      `In Old Saint Peter’s Basilica, the Frankish king Charles was crowned emperor by Pope Leo the Third, a ceremony later read as a rebirth of empire in the West. Charlemagne’s realm tied much of western and central Europe under one court, stimulating reforms in learning, law, and church administration.`
    ),
    source: {
      title: "Charlemagne — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Charlemagne",
    },
    status: "draft",
  },
  {
    id: "lindisfarne-raid",
    event:
      "Viking raiders sack the monastery on Lindisfarne off the Northumbrian coast",
    answer: { amount: 793, unit: "CE" },
    era: "postclassical_early",
    difficulty: "easy",
    type: "war",
    region: "Europe",
    emoji: "⛵",
    story: story(
      `Chroniclers recorded shock when seaborne attackers plundered the island monastery of Lindisfarne, killing monks and carrying off treasures. The raid is often treated as an opening drumbeat of the Viking Age in Britain, when Scandinavian fleets struck coasts from Ireland to Francia and settled far beyond.`
    ),
    source: {
      title: "Lindisfarne — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Lindisfarne",
    },
    status: "draft",
  },

  // MEDIUM (+2)
  {
    id: "venus-of-willendorf",
    event:
      "A sculptor carves the limestone figurine later nicknamed the Venus of Willendorf",
    answer: { amount: 30, unit: "kya" },
    era: "prehistory",
    difficulty: "medium",
    type: "culture",
    region: "Europe",
    emoji: "🪨",
    story: story(
      `Found near Willendorf on the Danube, the small limestone female figure with exaggerated features became an icon of Paleolithic art. Dated to the Gravettian, it joins other so-called Venus figurines that hint at shared symbolic traditions across Ice Age Europe, even as scholars debate fertility, identity, or other meanings.`
    ),
    source: {
      title: "Venus of Willendorf — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Venus_of_Willendorf",
    },
    status: "draft",
  },
  {
    id: "gutenberg-bible",
    event:
      "Johannes Gutenberg and his workshop print copies of the Bible with movable metal type in Mainz",
    answer: { amount: 1455, unit: "CE" },
    era: "recent",
    difficulty: "medium",
    type: "science_tech",
    region: "Europe",
    emoji: "📚",
    story: story(
      `In Mainz, a workshop combined movable metal type, oil-based ink, and a press to produce uniform Latin Bibles. Gutenberg’s project did not invent every piece of the technology, yet it proved print could scale books in Europe, accelerating literacy, scholarship, and the spread of Reformation ideas in later decades.`
    ),
    source: {
      title: "Gutenberg Bible — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Gutenberg_Bible",
    },
    status: "draft",
  },

  // HARD prehistory (+1)
  {
    id: "laetoli-footprints",
    event:
      "Hominins walk across fresh volcanic ash at Laetoli, leaving footprints that later harden into rock",
    answer: { amount: 3.7, unit: "mya" },
    era: "prehistory",
    difficulty: "hard",
    type: "natural_history",
    region: "Africa",
    emoji: "👣",
    story: story(
      `At Laetoli in Tanzania, Mary Leakey’s team uncovered trails of bipedal footprints pressed into soft volcanic ash that cemented into tuff. The tracks preserve stride and gait from australopithecine-era walkers, offering rare behavioral evidence that upright walking was already habitual millions of years before stone tools became common.`
    ),
    source: {
      title: "Laetoli — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Laetoli",
    },
    status: "draft",
  },

  // HARD ancient_early (+2)
  {
    id: "djoser-step-pyramid",
    event:
      "Imhotep oversees construction of Djoser’s Step Pyramid at Saqqara, pioneering large-scale stone monumental building in Egypt",
    answer: { amount: 2670, unit: "BCE" },
    era: "ancient_early",
    difficulty: "hard",
    type: "culture",
    region: "Africa",
    emoji: "🔺",
    story: story(
      `For King Djoser of Egypt’s Third Dynasty, the architect Imhotep stacked mastaba-like levels into a stepped pyramid inside a vast stone enclosure at Saqqara. The complex marked a shift from mudbrick royal tombs toward monumental limestone architecture that later Old Kingdom builders would refine into true smooth-sided pyramids.`
    ),
    source: {
      title: "Pyramid of Djoser — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Pyramid_of_Djoser",
    },
    status: "draft",
  },
  {
    id: "sargon-of-akkad",
    event:
      "Sargon of Akkad forges what many call the first multi-ethnic empire in Mesopotamia",
    answer: { amount: 2334, unit: "BCE" },
    era: "ancient_early",
    difficulty: "hard",
    type: "politics",
    region: "Asia",
    emoji: "🏛️",
    story: story(
      `Later Mesopotamian tradition credited Sargon with rising from obscure origins to conquer Sumerian city-states and rule from Akkad. His dynasty standardized administration across a wide riverine territory, and later kings invoked his memory as a model of empire even after Akkad itself fell to invasion and internal strain.`
    ),
    source: {
      title: "Sargon of Akkad — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Sargon_of_Akkad",
    },
    status: "draft",
  },

  // HARD ancient_late (+2)
  {
    id: "ashoka-edicts",
    event:
      "Emperor Ashoka has moral edicts carved on pillars and rocks across the Mauryan Empire after the Kalinga war",
    answer: { amount: 260, unit: "BCE" },
    era: "ancient_late",
    difficulty: "hard",
    type: "religion",
    region: "Asia",
    emoji: "🪨",
    story: story(
      `After a bloody conquest of Kalinga, the Mauryan emperor Ashoka proclaimed a turn toward dhamma in inscriptions spread from Afghanistan to southern India. The edicts urge restraint, welfare, and religious tolerance, and they remain primary sources for early Buddhism’s entanglement with imperial power in South Asia.`
    ),
    source: {
      title: "Edicts of Ashoka — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Edicts_of_Ashoka",
    },
    status: "draft",
  },
  {
    id: "terracotta-army",
    event:
      "Craftsmen bury thousands of life-size terracotta soldiers to guard the tomb of China’s First Emperor",
    answer: { amount: 210, unit: "BCE" },
    era: "ancient_late",
    difficulty: "hard",
    type: "culture",
    region: "Asia",
    emoji: "🪖",
    story: story(
      `Near modern Xi’an, pits filled with molded clay infantry, chariots, and horses were sealed as part of Qin Shi Huang’s funerary landscape. Accidentally found by well diggers in the twentieth century, the Terracotta Army shows industrial-scale workshop production harnessed to one ruler’s vision of power continuing after death.`
    ),
    source: {
      title: "Terracotta Army — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Terracotta_Army",
    },
    status: "draft",
  },

  // HARD postclassical_early (+2)
  {
    id: "baghdad-founded",
    event:
      "The Abbasid caliph al-Mansur founds a new round capital, Baghdad, on the Tigris",
    answer: { amount: 762, unit: "CE" },
    era: "postclassical_early",
    difficulty: "hard",
    type: "politics",
    region: "Asia",
    emoji: "🏙️",
    story: story(
      `Al-Mansur chose a site on the Tigris for a planned circular city that became the Abbasid capital. Baghdad grew into a commercial and scholarly hub of the Islamic Golden Age, drawing traders and translators even as later centuries brought sieges, shifting dynasties, and the city’s enduring place in world memory.`
    ),
    source: {
      title: "Baghdad — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Baghdad",
    },
    status: "draft",
  },
  {
    id: "sutton-hoo-burial",
    event:
      "An East Anglian community buries a ship with lavish treasures under a mound at Sutton Hoo",
    answer: { amount: 625, unit: "CE" },
    era: "postclassical_early",
    difficulty: "hard",
    type: "culture",
    region: "Europe",
    emoji: "💎",
    story: story(
      `Under mounds above the River Deben, excavators uncovered a ghost outline of a ship and a chamber of gold, garnet cloisonné, and imported silver. Usually linked to early East Anglian royalty, Sutton Hoo transformed understanding of Anglo-Saxon England’s wealth, craft, and connections across the North Sea world.`
    ),
    source: {
      title: "Sutton Hoo — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Sutton_Hoo",
    },
    status: "draft",
  },

  // HARD recent (+3)
  {
    id: "fall-of-tenochtitlan",
    event:
      "Spanish forces and Indigenous allies capture Tenochtitlan, ending the Aztec Empire’s capital on Lake Texcoco",
    answer: { amount: 1521, unit: "CE" },
    era: "recent",
    difficulty: "hard",
    type: "war",
    region: "North America",
    emoji: "🏞️",
    story: story(
      `After alliances, epidemic disease, and a brutal siege, Hernán Cortés and Indigenous partners took the island city of Tenochtitlan. The fall opened New Spain’s colonial order over the Valley of Mexico, even as many Mesoamerican communities continued to negotiate survival, labor, and faith under Spanish rule.`
    ),
    source: {
      title: "Fall of Tenochtitlan — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Fall_of_Tenochtitlan",
    },
    status: "draft",
  },
  {
    id: "thirty-years-war-start",
    event:
      "The Defenestration of Prague helps ignite the Thirty Years’ War across the Holy Roman Empire",
    answer: { amount: 1618, unit: "CE" },
    era: "recent",
    difficulty: "hard",
    type: "war",
    region: "Europe",
    emoji: "🪟",
    story: story(
      `Protestant nobles in Bohemia threw imperial officials from a castle window, a spark in a longer religious and dynastic crisis. The conflict drew in much of Europe, devastating German lands with mercenary armies and famine before the Peace of Westphalia redrew sovereignty norms that shaped modern diplomacy.`
    ),
    source: {
      title: "Thirty Years' War — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Thirty_Years%27_War",
    },
    status: "draft",
  },
  {
    id: "meiji-restoration",
    event:
      "Japan’s Meiji leaders overthrow the Tokugawa shogunate and restore imperial rule in a modernizing revolution from above",
    answer: { amount: 1868, unit: "CE" },
    era: "recent",
    difficulty: "hard",
    type: "politics",
    region: "Asia",
    emoji: "🏯",
    story: story(
      `Facing unequal treaties and domestic unrest, coalitions around the young emperor toppled the Tokugawa bakufu and proclaimed a restored imperial government. Meiji reforms abolished domains, built conscript armies and industry, and remade Japan into a centralized state that soon competed with Western empires in East Asia.`
    ),
    source: {
      title: "Meiji Restoration — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Meiji_Restoration",
    },
    status: "draft",
  },
];

const ids = new Set(existing.map((e) => e.id));
for (const e of added) {
  if (ids.has(e.id)) throw new Error(`Duplicate id: ${e.id}`);
  ids.add(e.id);
}

const all = [...existing, ...added];
const byD = { easy: 0, medium: 0, hard: 0 };
const byED = {};
for (const e of all) {
  byD[e.difficulty]++;
  const k = `${e.era}|${e.difficulty}`;
  byED[k] = (byED[k] || 0) + 1;
}

if (byD.easy !== 20 || byD.medium !== 10 || byD.hard !== 20) {
  throw new Error(`Bad totals: ${JSON.stringify(byD)}`);
}

fs.writeFileSync(path, JSON.stringify(all, null, 2) + "\n");
console.log(`Wrote ${all.length} events → ${path}`);
console.log(byD);
console.log(byED);
