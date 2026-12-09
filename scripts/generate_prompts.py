#!/usr/bin/env python3
"""
Build prompt-candidates.json from liked events.

Prompts are LLM-authored plain sentences that merge title + significance.
Heuristic string-joining is intentionally NOT used.

Optional: set OPENAI_API_KEY to regenerate via API (gpt-4o-mini):
  python scripts/generate_prompts.py --llm
"""
from __future__ import annotations

import argparse
import json
import os
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CAND = ROOT / "data" / "event-candidates.json"
ERATINGS = ROOT / "data" / "event-candidate-ratings.json"
OUT = ROOT / "data" / "prompt-candidates.json"
RATINGS_OUT = ROOT / "data" / "prompt-ratings.json"
PROFILE = ROOT / "data" / "prompt-taste-profile.json"

ERA_MAP = {
    "prehistory": "prehistory",
    "ancient_early": "ancient_early",
    "ancient_late": "ancient_late",
    "postclassical_early": "postclassical_early",
    "medieval": "postclassical_early",
    "early_modern": "recent",
    "recent": "recent",
}
REGION_MAP = {
    "Global": "Global",
    "Africa": "Africa",
    "Asia": "Asia",
    "Europe": "Europe",
    "North America": "North America",
    "South America": "South America",
    "Oceania": "Oceania",
    "Americas": "North America",
}
REGION_OVERRIDE = {
    "cand-inca-empire": "South America",
    "cand-aztec-mexica": "North America",
    "cand-american-independence": "North America",
    "cand-powered-flight": "North America",
}
TYPE_MAP = {
    "natural_history": "natural_history",
    "politics": "politics",
    "science_tech": "science_tech",
    "religion": "religion",
    "disaster": "disaster",
    "war": "war",
    "exploration": "exploration",
    "economy": "economy",
    "culture": "culture",
}

# LLM-authored merges: event + significance -> one concise readable sentence.
# Style: plain, not flowery; name the event; include why it matters; no year numerals.
LLM_PROMPTS = {
    "cand-earth-forms": "Earth accretes as a planet, establishing the home world for all known life.",
    "cand-origin-of-life": "Life begins on Earth, and every organism afterward descends from that transition to biology.",
    "cand-eukaryotes": "Eukaryotic cells arise with nuclei, forming the cellular basis of animals, plants, and fungi.",
    "cand-ediacaran-multicellular": "Large multicellular life appears in the Ediacaran, bridging earlier microbes to later animal ecosystems.",
    "cand-cambrian-explosion": "The Cambrian explosion fills the seas with most major animal body plans, founding animal diversity.",
    "cand-land-plants": "Plants colonize land, greening the continents and beginning soils, carbon cycles, and land habitats.",
    "cand-animals-on-land": "Animals permanently colonize land, bringing food webs out of the water onto the continents.",
    "cand-tetrapods": "Tetrapods move onto land as limbed vertebrates leave full-time aquatic life, ancestral to amphibians, reptiles, birds, and mammals.",
    "cand-end-permian": "The end-Permian mass extinction causes the largest known die-off and resets Earth life before dinosaurs and mammals rise.",
    "cand-homo-sapiens": "Anatomically modern Homo sapiens appear in Africa, beginning our species and the ancestry of all living humans.",
    "cand-out-of-africa": "Modern humans expand out of Africa in the founding migration that peoples Eurasia and beyond.",
    "cand-agriculture": "The agricultural revolution begins as food production enables villages, states, and dense civilizations.",
    "cand-writing": "Writing is invented, making records, law, literature, and lasting administration possible.",
    "cand-axial-buddha": "The Buddha's teaching career founds Buddhism, beginning a major world religion that reshapes Asia.",
    "cand-axial-confucius": "The Confucian tradition takes shape as an ethical-political system that structures East Asian governance for millennia.",
    "cand-persian-empire": "The Achaemenid Persian Empire becomes the first super-regional empire spanning three continents and a model of imperial administration.",
    "cand-classical-athens-democracy": "Classical Athenian democracy becomes an influential experiment in citizen self-rule and lasting political vocabulary.",
    "cand-alexander": "Alexander's conquests create a Hellenistic world that spreads Greek political and cultural influence across Egypt and Asia.",
    "cand-qin-unify-china": "Qin unifies China and creates the imperial Chinese state template of standardization and central rule.",
    "cand-roman-empire-peak-or-augustus": "Under Augustus, the Roman Empire brings the Mediterranean under one imperial system with a lasting legal and infrastructure legacy.",
    "cand-jesus-christianity": "The life of Jesus begins Christianity, founding a world religion that remakes Europe, Africa, and global politics.",
    "cand-constantine-christian-empire": "Constantine elevates Christian power in Rome, moving Christianity from a persecuted sect to an imperial religion.",
    "cand-fall-western-rome": "The Western Roman Empire collapses, ending classical Mediterranean political unity in the West as the medieval order begins.",
    "cand-justinian-plague": "The Justinianic plague becomes the first recorded bubonic pandemic and a massive demographic shock.",
    "cand-islam-begins": "Islam rises with the Hijra and early community, founding a world religion and a rapidly expanding political order.",
    "cand-abbasid-baghdad": "Abbasid Baghdad becomes an imperial and scientific hub, a capital of trade, translation, and learning.",
    "cand-charlemagne": "Charlemagne is crowned emperor, rebooting the western imperial idea and shaping medieval European political geography.",
    "cand-norman-conquest": "The Norman Conquest of England remakes the English state, its language elite, and its ties to continental Europe.",
    "cand-mongol-empire": "Mongol expansions build the largest contiguous land empire and rewire Eurasian trade, violence, and exchange.",
    "cand-black-death": "The Black Death kills a huge share of Afro-Eurasia's population and transforms labor, faith, and states.",
    "cand-printing-press": "Movable-type printing spreads in Europe with Gutenberg, accelerating the Reformation, science, and literacy through mass text reproduction.",
    "cand-fall-constantinople": "The Ottomans take Constantinople, ending the Byzantine Empire and anchoring a new Eurasian imperial order.",
    "cand-columbian-exchange": "Columbian voyages begin the Atlantic exchange that links the hemispheres as crops, people, silver, and disease remake the global economy.",
    "cand-protestant-reformation": "The Protestant Reformation splits Western Christianity and fuels wars, literacy, and modern confessional states.",
    "cand-scientific-revolution": "The Scientific Revolution from Copernicus to Newton remakes authority over nature through mathematical physics and empiricism.",
    "cand-industrial-revolution": "The Industrial Revolution begins as fossil-fueled machines transform energy, cities, wealth, and the planet.",
    "cand-american-independence": "The American Declaration of Independence marks a republican break from empire and becomes a model text for later revolutions.",
    "cand-french-revolution": "The French Revolution overthrows the ancien regime and exports nationalism, rights talk, and modern politics.",
    "cand-ww1": "World War I begins, destroying empires and birthing mass industrial war and the short twentieth century.",
    "cand-russian-revolution": "The Russian Revolution creates Soviet power, the first enduring Marxist state and a bipolar twentieth-century ideology.",
    "cand-ww2-end-un": "World War II ends and the UN order begins as fascism is defeated and the nuclear US-Soviet age frames the late century.",
    "cand-decolonization": "A postwar decolonization wave ends formal European empires across Asia and Africa and remaps sovereignty.",
    "cand-moon-landing": "Apollo 11 lands on the Moon, putting the first humans on another world at the peak of Cold War techno-politics.",
    "cand-berlin-wall-fall": "The Berlin Wall falls, symbolizing and accelerating the end of the Cold War in Europe.",
    "cand-moon-forms": "The Moon forms after a giant impact, creating Earth's large satellite that stabilizes climate and tides for later life.",
    "cand-photosynthesis": "Photosynthesis evolves as life learns to harvest sunlight and begins pumping oxygen into the atmosphere.",
    "cand-vertebrates": "The first vertebrates appear as animals with backbones, founding the lineage that leads to fish, tetrapods, and humans.",
    "cand-mammal-origins": "Mammals originate as warm-blooded, milk-feeding vertebrates that later inherit the post-dinosaur world.",
    "cand-flowering-plants": "Flowering plants radiate as angiosperms transform ecosystems with flowers, fruits, and pollinator partnerships.",
    "cand-primates": "Primates appear as tree-living mammals with grasping hands and forward eyes, beginning the line that includes humans.",
    "cand-holocene-begins": "The last Ice Age ends and the Holocene begins, opening a warmer, stabler climate window for farming and civilization.",
    "cand-control-of-fire": "Humans control fire, gaining cooked food, warmth, and night light as a lasting energy and safety advantage.",
    "cand-homo-erectus-dispersal": "Homo erectus spreads beyond Africa as the first human species to colonize much of Eurasia.",
    "cand-dog-domestication": "Dogs are domesticated in the first animal partnership that reshapes hunting, guarding, and human societies.",
    "cand-horse-domestication": "Horses are domesticated, and riding and draft power transform travel, war, and steppe empires.",
    "cand-bronze-metallurgy": "Bronze Age metallurgy spreads as alloyed metal tools and weapons raise the productive and military ceiling of early states.",
    "cand-wheel": "The wheel is invented for transport, and wheeled vehicles multiply the speed and scale of trade and armies.",
    "cand-phoenician-alphabet": "Alphabetic writing spreads from the Levant as a small set of letters makes literacy far easier and seeds later alphabets.",
    "cand-iron-smelting": "Iron smelting becomes widespread, putting cheaper hard metal tools and weapons beyond scarce bronze elites.",
    "cand-han-china": "Han China consolidates a lasting imperial order of bureaucracy, ideology, and later exams that shapes East Asia for centuries.",
    "cand-silk-roads": "Silk Road networks link Eurasia as long-distance routes move goods, ideas, and diseases across continents.",
    "cand-paper-china": "Paper is invented in China as a cheap writing surface that multiplies record-keeping, exams, and later printing.",
    "cand-justinian-code": "Justinian's law code is compiled, reorganizing Roman law into a reference that shapes medieval and modern legal systems.",
    "cand-gunpowder-warfare": "Gunpowder weapons remake warfare as explosives and guns break the old castle-and-knight monopoly on military power.",
    "cand-zero-numeral": "Positional zero transforms calculation as place-value numerals make advanced math and accounting practical.",
    "cand-inca-empire": "The Inca Empire unifies the Andes into a vast state linked by roads, storehouses, and centralized rule without wheeled transport.",
    "cand-aztec-mexica": "Mexica power peaks in central Mexico as a dense Mesoamerican empire concentrates people, tribute, and ritual power before European contact.",
    "cand-atlantic-slave-trade": "The Atlantic slave trade becomes a system in which forced African labor fuels New World plantations and reshapes demographics on three continents.",
    "cand-voc-joint-stock": "The Dutch East India Company pioneers the joint-stock empire firm, letting investors pool capital for global trade and colonial power.",
    "cand-enlightenment": "Enlightenment ideas challenge old authority as reason, rights, and skepticism of absolute rule reshape Atlantic politics and science.",
    "cand-steam-engine": "Practical steam power takes off as engines that turn heat into motion unlock factories, mines, and railways.",
    "cand-abolition-britain": "Britain abolishes the slave trade, and a major imperial power's ban accelerates a global turn against legal slavery.",
    "cand-meiji-restoration": "The Meiji Restoration remakes Japan by overturning feudal rule and industrializing into a modern great power within decades.",
    "cand-germ-theory": "Germ theory remakes medicine by proving microbes cause disease and enabling hygiene, vaccines, and surgery that slash death rates.",
    "cand-darwin-evolution": "Darwin publishes evolution by natural selection, offering a unifying theory of life's diversity that reshapes biology and humanity's place in nature.",
    "cand-electric-power": "Electric power enters daily life as generated electricity lights cities and runs motors, remaking work and night.",
    "cand-telegraph-global": "Telegraph cables shrink the world by carrying near-instant messages across oceans so governments and markets can act at global speed.",
    "cand-scramble-africa": "European powers partition Africa in a colonial carve-up that imposes foreign borders and extraction across nearly an entire continent.",
    "cand-powered-flight": "Powered airplane flight begins as humans leave the ground under engine power, launching modern air travel and air war.",
    "cand-penicillin": "Antibiotics enter medicine as drugs that kill bacteria turn once-fatal infections into treatable illnesses.",
    "cand-dna-structure": "DNA's double helix is revealed, mapping the molecule of heredity and founding modern genetics and biotech.",
    "cand-sputnik": "Sputnik opens the Space Age as an artificial satellite proves spaceflight is real and triggers a global tech race.",
    "cand-prc-1949": "The People's Republic of China is founded as the world's most populous country remakes itself under Communist Party rule.",
    "cand-india-independence": "India wins independence amid Partition as British rule ends and a new democracy is born with mass displacement and new borders.",
    "cand-green-revolution": "The Green Revolution multiplies harvests as high-yield crops and fertilizers help avert famine for hundreds of millions.",
    "cand-internet": "Internet protocols connect computers worldwide, turning isolated machines into a global information system.",
}

PHRASE_HINTS = [
    (r"battle|war|conquest|invade", "battle"),
    (r"invent|engine|printing|paper|wheel|alphabet|internet|telegraph|electric|steam|antibiotic|gunpowder|zero", "invention"),
    (r"discover|dna|germ|sputnik|moon landing|darwin", "discovery"),
    (r"extinction|plague|death|collapse|fall of", "catastrophe"),
    (r"empire|found|independence|republic|unif", "founding"),
    (r"abolition|reform|enlightenment|decree|code|democracy", "decree_reform"),
    (r"buddha|jesus|islam|muhammad|luther|confucius|christian", "named_actor"),
]


def clean(s: str) -> str:
    s = s or ""
    for a, b in (
        ("\u2014", " - "),
        ("\u2013", "-"),
        ("\u2018", "'"),
        ("\u2019", "'"),
        ("\u201c", '"'),
        ("\u201d", '"'),
        ("\ufeff", ""),
    ):
        s = s.replace(a, b)
    return re.sub(r"\s+", " ", s).strip()


def guess_phrasing(e):
    blob = f"{e.get('title','')} {e.get('type','')}".lower()
    if e.get("type") == "natural_history":
        return "natural_origin"
    for pat, name in PHRASE_HINTS:
        if re.search(pat, blob):
            return name
    if e.get("type") == "religion":
        return "named_actor"
    return "founding"


def length_bucket(text):
    n = len(text.split())
    if n <= 16:
        return "short"
    if n <= 28:
        return "medium"
    return "long"


def noun_density(text):
    caps = [w for w in text.split()[1:] if w[:1].isupper()]
    if len(caps) <= 1:
        return "low"
    if len(caps) <= 3:
        return "medium"
    return "high"


def answer_from_when(when):
    if not when:
        return {"amount": 0, "unit": "CE"}
    unit = when.get("unit", "CE")
    amount = when.get("amount", 0)
    if unit not in ("CE", "BCE", "kya", "mya", "bya"):
        unit = "CE"
    return {"amount": amount, "unit": unit}


SYSTEM = """You write HistoTap history game prompts.
Merge the EVENT title and SIGNIFICANCE into ONE concise, natural English sentence.
Rules:
- Plain and readable; not flowery or novelistic
- Name the event clearly and include why it matters
- No year numerals or date phrases that give away the answer
- No dash-separated fragments; no awkward comma lists of unfinished ideas
- Output ONLY the sentence, nothing else"""


def llm_merge(title: str, significance: str) -> str:
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        raise SystemExit("OPENAI_API_KEY not set. Use bundled LLM_PROMPTS or export a key and pass --llm.")
    body = json.dumps(
        {
            "model": "gpt-4o-mini",
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {
                    "role": "user",
                    "content": f"EVENT: {title}\nSIGNIFICANCE: {significance}",
                },
            ],
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=body,
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["choices"][0]["message"]["content"].strip().strip('"')
    if text.count(".") > 1:
        text = text.split(".")[0].strip() + "."
    return text


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--llm", action="store_true", help="Call OpenAI to regenerate sentence merges")
    args = ap.parse_args()

    candidates = json.loads(CAND.read_text(encoding="utf-8"))["events"]
    ratings = json.loads(ERATINGS.read_text(encoding="utf-8")).get("ratings") or {}
    liked = [e for e in candidates if ratings.get(e["id"]) == 1]

    prompts = []
    missing = []
    for e in liked:
        eid = e["id"]
        title = clean(e.get("title") or "")
        sig = clean(e.get("significance") or "")
        if args.llm:
            text = llm_merge(title, sig)
        elif eid in LLM_PROMPTS:
            text = LLM_PROMPTS[eid]
        else:
            missing.append(eid)
            continue
        if not text.endswith("."):
            text += "."
        phrasing = guess_phrasing(e)
        prompts.append(
            {
                "id": f"prompt-{eid}",
                "eventId": eid,
                "eventTitle": title,
                "prompt": text,
                "significance": sig,
                "answer": answer_from_when(e.get("when")),
                "era": ERA_MAP.get(e.get("era"), "recent"),
                "type": TYPE_MAP.get(e.get("type"), "politics"),
                "region": REGION_OVERRIDE.get(eid) or REGION_MAP.get(e.get("region"), "Global"),
                "importance": e.get("importance", 5),
                "popularity": e.get("popularity", 3),
                "phrasing": phrasing,
                "traits": {
                    "lead": "llm_merged_sentence",
                    "style": "plain_sentence",
                    "voice": "mixed",
                    "nounDensity": noun_density(text),
                    "length": length_bucket(text),
                    "hook": "consequence",
                    "yearLeak": bool(re.search(r"\b\d{3,4}\b", text)),
                },
                "difficulty": "unrated",
                "status": "draft",
            }
        )

    if missing:
        raise SystemExit(f"Missing LLM prompts for: {missing}")

    OUT.write_text(
        json.dumps(
            {
                "generatedAt": datetime.now(timezone.utc).isoformat(),
                "style": "llm_merged_plain_sentence",
                "count": len(prompts),
                "guidance": {
                    "rateWith": "python scripts/rate_prompts.py",
                    "rule": "One concise readable sentence merging event + significance.",
                    "regen": "python scripts/generate_prompts.py  OR  --llm with OPENAI_API_KEY",
                },
                "prompts": prompts,
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    if RATINGS_OUT.exists():
        RATINGS_OUT.unlink()
    if PROFILE.exists():
        PROFILE.unlink()
    print(f"Wrote {len(prompts)} LLM sentence prompts -> {OUT}")
    for p in prompts[:5]:
        print(" ", p["prompt"])


if __name__ == "__main__":
    main()
