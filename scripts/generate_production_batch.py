#!/usr/bin/env python3
"""Write a fresh prompt-candidate batch excluding already-rated production titles.

Usage:
  python scripts/generate_production_batch.py

Creates/overwrites data/prompt-candidates-batch3.json (next free batchN).
Then resume rating:
  python scripts/rate_production_pool.py
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
RATINGS = DATA / "production-pool-ratings.json"


def norm(s: str) -> str:
    s = (s or "").strip().lower()
    s = s.replace("–", "-").replace("—", "-")
    s = re.sub(r"\s+", " ", s)
    return s


def blocked_titles() -> set[str]:
    out: set[str] = set()
    if RATINGS.exists():
        state = json.loads(RATINGS.read_text(encoding="utf-8"))
        for v in (state.get("ratings") or {}).values():
            if v.get("title"):
                out.add(norm(v["title"]))
            if v.get("prompt"):
                out.add(norm(v["prompt"]))
    # Also skip titles already sitting in any prompt/event candidate file
    for path in sorted(DATA.glob("prompt-candidates*.json")) + sorted(
        DATA.glob("event-candidates*.json")
    ):
        raw = json.loads(path.read_text(encoding="utf-8"))
        for p in raw.get("prompts") or []:
            out.add(norm(p.get("eventTitle") or p.get("title") or ""))
        for e in raw.get("events") or []:
            out.add(norm(e.get("title") or ""))
    out.discard("")
    return out


def next_batch_path() -> tuple[Path, int]:
    n = 3
    while (DATA / f"prompt-candidates-batch{n}.json").exists():
        n += 1
    return DATA / f"prompt-candidates-batch{n}.json", n


# New playable prompts — biased toward recognizable / easy-leaning topics.
# Fields match the production rater’s prompt schema.
CANDIDATES = [
    # Easy-leaning modern / famous
    ("magna-carta", "Magna Carta is sealed", "English barons force King John to accept a written limit on royal power at Runnymede.", {"year": 1215, "era": "CE"}, "postclassical_early", "politics", "Europe", 5, 5, "easy"),
    ("fall-of-constantinople-1453", "Constantinople falls to the Ottomans", "Mehmed II takes the Byzantine capital, ending the Eastern Roman Empire.", {"year": 1453, "era": "CE"}, "postclassical_early", "war", "Europe", 5, 5, "easy"),
    ("columbus-1492", "Columbus reaches the Caribbean", "An Atlantic crossing opens sustained contact between Europe and the Americas.", {"year": 1492, "era": "CE"}, "recent", "exploration", "Global", 5, 5, "easy"),
    ("luther-95-theses", "Luther posts the Ninety-five Theses", "A public challenge to church practice sparks the Protestant Reformation.", {"year": 1517, "era": "CE"}, "recent", "religion", "Europe", 5, 5, "easy"),
    ("spanish-armada", "Spanish Armada sails against England", "Philip II’s failed invasion fleet marks a turning point in Atlantic power.", {"year": 1588, "era": "CE"}, "recent", "war", "Europe", 4, 5, "easy"),
    ("galileo-telescope", "Galileo turns a telescope on the sky", "Jupiter’s moons and lunar mountains help overturn an Earth-centered cosmos.", {"year": 1609, "era": "CE"}, "recent", "science_tech", "Europe", 5, 5, "easy"),
    ("mayflower", "Mayflower Pilgrims land in New England", "An early English colony plants a lasting foothold in northeastern North America.", {"year": 1620, "era": "CE"}, "recent", "exploration", "North America", 4, 5, "easy"),
    ("newton-principia", "Newton publishes the Principia", "A mathematical account of motion and gravity remakes science and engineering.", {"year": 1687, "era": "CE"}, "recent", "science_tech", "Europe", 5, 4, "easy"),
    ("american-declaration", "American Declaration of Independence", "Thirteen colonies publicly break with Britain and claim national self-rule.", {"year": 1776, "era": "CE"}, "recent", "politics", "North America", 5, 5, "easy"),
    ("french-revolution-bastille", "Storming of the Bastille", "A Paris crowd attacks a royal fortress, symbolically opening the French Revolution.", {"year": 1789, "era": "CE"}, "recent", "politics", "Europe", 5, 5, "easy"),
    ("watt-steam-engine", "Watt’s improved steam engine spreads", "Efficient steam power accelerates factories, mines, and the Industrial Revolution.", {"year": 1776, "era": "CE"}, "recent", "science_tech", "Europe", 5, 4, "easy"),
    ("napoleon-emperor", "Napoleon crowns himself emperor", "A revolutionary general turns France into an empire that remakes Europe’s map.", {"year": 1804, "era": "CE"}, "recent", "politics", "Europe", 5, 5, "easy"),
    ("louisiana-purchase", "Louisiana Purchase", "The United States buys a vast western territory from France in one stroke.", {"year": 1803, "era": "CE"}, "recent", "politics", "North America", 4, 4, "easy"),
    ("darwin-origin", "Darwin publishes On the Origin of Species", "Natural selection becomes the central explanation for the diversity of life.", {"year": 1859, "era": "CE"}, "recent", "science_tech", "Europe", 5, 5, "easy"),
    ("lincoln-gettysburg", "Gettysburg Address", "Lincoln reframes the Civil War as a fight for a nation ‘conceived in liberty.’", {"year": 1863, "era": "CE"}, "recent", "politics", "North America", 4, 5, "easy"),
    ("meiji-restoration", "Meiji Restoration begins", "Japan topples shogunal rule and launches a rapid modernizing state.", {"year": 1868, "era": "CE"}, "recent", "politics", "Asia", 5, 4, "easy"),
    ("telephone-bell", "Bell demonstrates the telephone", "Speech sent by wire launches a new era of instant long-distance talk.", {"year": 1876, "era": "CE"}, "recent", "science_tech", "North America", 4, 5, "easy"),
    ("edison-light", "Edison’s practical electric light", "A usable indoor lamp helps electrify cities and night-time work.", {"year": 1879, "era": "CE"}, "recent", "science_tech", "North America", 4, 5, "easy"),
    ("wright-flight", "Wright brothers’ first powered flight", "A controlled airplane flight at Kitty Hawk opens the age of aviation.", {"year": 1903, "era": "CE"}, "recent", "science_tech", "North America", 5, 5, "easy"),
    ("einstein-relativity", "Einstein publishes special relativity", "Space and time become linked, remaking physics from light to energy.", {"year": 1905, "era": "CE"}, "recent", "science_tech", "Europe", 5, 5, "easy"),
    ("titanic-sinking", "Titanic sinks", "The ‘unsinkable’ liner’s loss shocks the world and remakes maritime safety.", {"year": 1912, "era": "CE"}, "recent", "disaster", "Global", 4, 5, "easy"),
    ("ww1-starts", "World War I begins", "A European alliance war becomes a global industrial conflict.", {"year": 1914, "era": "CE"}, "recent", "war", "Global", 5, 5, "easy"),
    ("russian-revolution-1917", "Bolsheviks seize power in Russia", "A communist government takes Russia out of the old imperial order.", {"year": 1917, "era": "CE"}, "recent", "politics", "Europe", 5, 5, "easy"),
    ("women-suffrage-us", "US women’s suffrage amendment", "The Nineteenth Amendment bars voting bans based on sex.", {"year": 1920, "era": "CE"}, "recent", "politics", "North America", 5, 5, "easy"),
    ("penicillin-fleming", "Fleming notices penicillin", "A mold’s antibacterial effect seeds the antibiotic age.", {"year": 1928, "era": "CE"}, "recent", "science_tech", "Europe", 5, 5, "easy"),
    ("stock-market-1929", "Wall Street Crash of 1929", "A market collapse helps tip the world into the Great Depression.", {"year": 1929, "era": "CE"}, "recent", "economy", "Global", 5, 5, "easy"),
    ("hitler-chancellor", "Hitler becomes German chancellor", "Nazis take power legally, then dismantle the Weimar democracy.", {"year": 1933, "era": "CE"}, "recent", "politics", "Europe", 5, 5, "easy"),
    ("pearl-harbor", "Attack on Pearl Harbor", "Japan’s strike pulls the United States fully into World War II.", {"year": 1941, "era": "CE"}, "recent", "war", "North America", 5, 5, "easy"),
    ("dday", "D-Day landings in Normandy", "Allied forces open a western front that helps defeat Nazi Germany.", {"year": 1944, "era": "CE"}, "recent", "war", "Europe", 5, 5, "easy"),
    ("hiroshima", "Atomic bomb dropped on Hiroshima", "Nuclear weapons enter war and redefine global power and fear.", {"year": 1945, "era": "CE"}, "recent", "war", "Asia", 5, 5, "easy"),
    ("un-founded", "United Nations is founded", "A new world body aims to prevent another global war through collective talk.", {"year": 1945, "era": "CE"}, "recent", "politics", "Global", 5, 4, "easy"),
    ("india-independence", "India gains independence", "British rule ends and a new nation—and soon Pakistan—enter the map.", {"year": 1947, "era": "CE"}, "recent", "politics", "Asia", 5, 5, "easy"),
    ("israel-1948", "State of Israel declared", "A new Jewish state is proclaimed after the British Mandate ends.", {"year": 1948, "era": "CE"}, "recent", "politics", "Asia", 5, 5, "easy"),
    ("prc-1949", "People’s Republic of China proclaimed", "Communists win the Chinese Civil War and remake the world’s largest state.", {"year": 1949, "era": "CE"}, "recent", "politics", "Asia", 5, 5, "easy"),
    ("dna-structure", "Watson and Crick publish DNA’s structure", "The double helix explains how genetic information can copy itself.", {"year": 1953, "era": "CE"}, "recent", "science_tech", "Europe", 5, 5, "easy"),
    ("sputnik", "Sputnik 1 orbits Earth", "The first satellite opens the Space Age and a superpower tech race.", {"year": 1957, "era": "CE"}, "recent", "science_tech", "Global", 5, 5, "easy"),
    ("berlin-wall-built", "Berlin Wall goes up", "East Germany seals West Berlin, making the Cold War’s divide concrete.", {"year": 1961, "era": "CE"}, "recent", "politics", "Europe", 5, 5, "easy"),
    ("jfk-assassinated", "John F. Kennedy assassinated", "A US president’s murder shocks the world and scars American politics.", {"year": 1963, "era": "CE"}, "recent", "politics", "North America", 4, 5, "easy"),
    ("mlk-dream", "King delivers ‘I Have a Dream’", "A speech at the March on Washington becomes a civil-rights landmark.", {"year": 1963, "era": "CE"}, "recent", "politics", "North America", 5, 5, "easy"),
    ("apollo-11", "Apollo 11 lands on the Moon", "Humans walk on another world for the first time.", {"year": 1969, "era": "CE"}, "recent", "science_tech", "Global", 5, 5, "easy"),
    ("internet-arpanet", "ARPANET sends its first message", "A packet network seeds what becomes the public Internet.", {"year": 1969, "era": "CE"}, "recent", "science_tech", "North America", 5, 4, "easy"),
    ("watergate", "Nixon resigns after Watergate", "A scandal forces a US president from office and tests constitutional limits.", {"year": 1974, "era": "CE"}, "recent", "politics", "North America", 4, 5, "easy"),
    ("smallpox-eradicated", "Smallpox declared eradicated", "Vaccination ends a disease that had killed humans for centuries.", {"year": 1980, "era": "CE"}, "recent", "science_tech", "Global", 5, 4, "easy"),
    ("chernobyl", "Chernobyl nuclear disaster", "A reactor explosion spreads fallout and shakes faith in Soviet tech.", {"year": 1986, "era": "CE"}, "recent", "disaster", "Europe", 5, 5, "easy"),
    ("berlin-wall-falls", "Berlin Wall falls", "East Germans flood west as the Cold War’s symbol of division collapses.", {"year": 1989, "era": "CE"}, "recent", "politics", "Europe", 5, 5, "easy"),
    ("wwweb", "World Wide Web goes public", "A hyperlinked information system makes the Internet usable for everyone.", {"year": 1991, "era": "CE"}, "recent", "science_tech", "Global", 5, 5, "easy"),
    ("eu-maastricht", "Maastricht Treaty founds the EU", "European states deepen a political and economic union.", {"year": 1992, "era": "CE"}, "recent", "politics", "Europe", 4, 4, "medium"),
    ("rwanda-genocide", "Rwandan genocide", "Mass killing of Tutsi and moderate Hutu exposes the failure of outside powers.", {"year": 1994, "era": "CE"}, "recent", "war", "Africa", 5, 4, "medium"),
    ("september-11", "September 11 attacks", "Hijacked planes strike the US and reorder global security politics.", {"year": 2001, "era": "CE"}, "recent", "war", "North America", 5, 5, "easy"),
    ("iphone", "First iPhone announced", "A pocket computer-and-phone reshapes daily life and the mobile web.", {"year": 2007, "era": "CE"}, "recent", "science_tech", "North America", 4, 5, "easy"),
    ("arab-spring", "Arab Spring uprisings begin", "Mass protests challenge long-ruling regimes across the Arab world.", {"year": 2010, "era": "CE"}, "recent", "politics", "Asia", 4, 4, "medium"),
    ("paris-climate", "Paris climate agreement", "Nearly all nations pledge to limit warming through national climate plans.", {"year": 2015, "era": "CE"}, "recent", "politics", "Global", 4, 4, "medium"),
    ("covid-pandemic", "COVID-19 pandemic declared", "A novel coronavirus becomes a worldwide public-health emergency.", {"year": 2020, "era": "CE"}, "recent", "disaster", "Global", 5, 5, "easy"),
    # Ancient / medieval medium-hard
    ("hammurabi-code", "Hammurabi’s law stela is raised", "A Babylonian king publishes a lasting public code of justice.", {"year": 1754, "era": "BCE"}, "ancient_early", "politics", "Asia", 5, 4, "medium"),
    ("battle-of-kadesh", "Battle of Kadesh", "Egypt and the Hittites fight a chariot clash that ends in an early peace treaty.", {"year": 1274, "era": "BCE"}, "ancient_late", "war", "Asia", 4, 3, "hard"),
    ("troy-traditional", "Traditional fall of Troy", "Greek legend places the sack of Troy at the end of a long war.", {"year": 1184, "era": "BCE"}, "ancient_late", "war", "Europe", 3, 5, "medium"),
    ("davidic-jerusalem", "Jerusalem becomes an Israelite capital", "A highland polity centers on a city that later shapes Judaism and Christianity.", {"year": 1000, "era": "BCE"}, "ancient_late", "politics", "Asia", 4, 4, "medium"),
    ("rome-founding", "Traditional founding of Rome", "Roman legend dates the city’s birth to Romulus on the Tiber.", {"year": 753, "era": "BCE"}, "ancient_late", "politics", "Europe", 4, 5, "easy"),
    ("buddhas-death", "Buddha’s death (parinirvana)", "The historical Buddha’s passing anchors a world religion’s early calendar.", {"year": 483, "era": "BCE"}, "ancient_late", "religion", "Asia", 5, 4, "medium"),
    ("confucius", "Confucius teaches in Lu", "A Chinese thinker’s ethics become a lasting template for East Asian states.", {"year": 500, "era": "BCE"}, "ancient_late", "culture", "Asia", 5, 4, "medium"),
    ("marathon", "Battle of Marathon", "Athenians stop a Persian landing and later mythologize the long run home.", {"year": 490, "era": "BCE"}, "ancient_late", "war", "Europe", 4, 5, "easy"),
    ("parthenon", "Parthenon is completed", "Athens crowns the Acropolis with a temple that defines classical architecture.", {"year": 432, "era": "BCE"}, "ancient_late", "culture", "Europe", 4, 5, "easy"),
    ("alexander-dies", "Alexander the Great dies", "An empire from Greece to India fractures after its founder’s death in Babylon.", {"year": 323, "era": "BCE"}, "ancient_late", "politics", "Asia", 5, 5, "easy"),
    ("ashoka-edicts", "Ashoka’s edicts are carved", "A Mauryan emperor spreads Buddhist-tinged ethics across South Asia in stone.", {"year": 250, "era": "BCE"}, "ancient_late", "religion", "Asia", 4, 3, "medium"),
    ("han-founded", "Han dynasty founded", "A new Chinese empire sets institutions that define ‘China’ for centuries.", {"year": 202, "era": "BCE"}, "ancient_late", "politics", "Asia", 5, 3, "medium"),
    ("julius-caesar-assassinated", "Julius Caesar is assassinated", "Senators kill Rome’s dictator, opening the path from Republic to Empire.", {"year": 44, "era": "BCE"}, "ancient_late", "politics", "Europe", 5, 5, "easy"),
    ("actium", "Battle of Actium", "Octavian defeats Antony and Cleopatra, sealing one-man rule at Rome.", {"year": 31, "era": "BCE"}, "ancient_late", "war", "Europe", 4, 4, "medium"),
    ("jesus-crucifixion", "Crucifixion of Jesus", "A Roman execution becomes the central event of Christian faith.", {"year": 30, "era": "CE"}, "ancient_late", "religion", "Asia", 5, 5, "easy"),
    ("pompeii", "Vesuvius buries Pompeii", "An eruption freezes Roman town life under ash for later rediscovery.", {"year": 79, "era": "CE"}, "ancient_late", "disaster", "Europe", 5, 5, "easy"),
    ("hadrian-wall", "Hadrian’s Wall is begun", "Rome marks a northern frontier across Britain in stone.", {"year": 122, "era": "CE"}, "ancient_late", "politics", "Europe", 3, 4, "medium"),
    ("constantine-conversion", "Constantine favors Christianity", "An emperor’s turn helps make Christianity a religion of empire.", {"year": 312, "era": "CE"}, "ancient_late", "religion", "Europe", 5, 4, "medium"),
    ("council-nicaea", "Council of Nicaea", "Bishops define core Christian doctrine under imperial sponsorship.", {"year": 325, "era": "CE"}, "ancient_late", "religion", "Asia", 4, 3, "hard"),
    ("rome-sack-410", "Visigoths sack Rome", "Alaric’s capture of the city shocks a world that thought Rome eternal.", {"year": 410, "era": "CE"}, "postclassical_early", "war", "Europe", 5, 4, "medium"),
    ("attila", "Attila’s campaigns peak", "Hunnic power presses both Roman empires and reshapes migration politics.", {"year": 450, "era": "CE"}, "postclassical_early", "war", "Europe", 4, 4, "medium"),
    ("justinian-code", "Justinian’s law code compiled", "Roman law is reorganized into a text that later shapes Europe.", {"year": 534, "era": "CE"}, "postclassical_early", "politics", "Europe", 4, 3, "hard"),
    ("sui-canal", "Grand Canal links China’s rivers", "A north–south waterway binds Chinese empires economically.", {"year": 609, "era": "CE"}, "postclassical_early", "economy", "Asia", 4, 3, "hard"),
    ("hegira", "Hijra — Muhammad’s move to Medina", "The Islamic calendar begins as a community relocates from Mecca.", {"year": 622, "era": "CE"}, "postclassical_early", "religion", "Asia", 5, 4, "medium"),
    ("tang-founded", "Tang dynasty founded", "A cosmopolitan Chinese empire becomes a model across East Asia.", {"year": 618, "era": "CE"}, "postclassical_early", "politics", "Asia", 4, 3, "medium"),
    ("battle-tours", "Battle of Tours / Poitiers", "Frankish forces halt a Muslim raid deep into western Europe.", {"year": 732, "era": "CE"}, "postclassical_early", "war", "Europe", 4, 4, "medium"),
    ("charlemagne-crowned", "Charlemagne crowned emperor", "A Frankish king is crowned in Rome, reviving a western imperial title.", {"year": 800, "era": "CE"}, "postclassical_early", "politics", "Europe", 5, 4, "easy"),
    ("viking-lindisfarne", "Vikings raid Lindisfarne", "A monastery attack signals the start of the Viking Age in western eyes.", {"year": 793, "era": "CE"}, "postclassical_early", "war", "Europe", 4, 5, "easy"),
    ("baghdad-founded", "Baghdad is founded", "The Abbasid capital becomes a hub of learning and administration.", {"year": 762, "era": "CE"}, "postclassical_early", "politics", "Asia", 4, 3, "medium"),
    ("norman-conquest", "Norman Conquest of England", "William of Normandy seizes the English crown after Hastings.", {"year": 1066, "era": "CE"}, "postclassical_early", "war", "Europe", 5, 5, "easy"),
    ("investiture-canossa", "Henry IV at Canossa", "A Holy Roman emperor submits to a pope in a clash over church power.", {"year": 1077, "era": "CE"}, "postclassical_early", "religion", "Europe", 3, 2, "hard"),
    ("genghis-khan", "Genghis Khan proclaimed", "Mongol unification begins an empire that will span Eurasia.", {"year": 1206, "era": "CE"}, "postclassical_early", "politics", "Asia", 5, 5, "easy"),
    ("magna-carta-reissue", "Magna Carta reissued under Henry III", "The charter’s later confirmations entrench limits on English kings.", {"year": 1225, "era": "CE"}, "postclassical_early", "politics", "Europe", 3, 3, "hard"),
    ("black-death", "Black Death reaches Europe", "Plague kills a huge share of Europeans and reshapes labor and faith.", {"year": 1347, "era": "CE"}, "postclassical_early", "disaster", "Europe", 5, 5, "easy"),
    ("ming-founded", "Ming dynasty founded", "Chinese rebels replace Mongol Yuan rule with a new native dynasty.", {"year": 1368, "era": "CE"}, "postclassical_early", "politics", "Asia", 4, 3, "medium"),
    ("timbuktu-sankore", "Timbuktu’s learning culture flourishes", "West African scholarship and trade make the city famous across the Sahara.", {"year": 1450, "era": "CE"}, "postclassical_early", "culture", "Africa", 4, 3, "medium"),
    ("gutenberg-bible", "Gutenberg Bible printed", "Movable-type printing spreads books far beyond monastery scriptoria.", {"year": 1455, "era": "CE"}, "postclassical_early", "science_tech", "Europe", 5, 5, "easy"),
    ("reconquista-ends", "Granada falls — Reconquista ends", "Christian kingdoms complete the conquest of Muslim Iberia.", {"year": 1492, "era": "CE"}, "recent", "war", "Europe", 4, 4, "medium"),
    # Deep time / hard
    ("snowball-earth", "Snowball Earth glaciations", "Ice may have reached the tropics, resetting climate and life’s chemistry.", {"amount": 700, "unit": "mya"}, "prehistory", "natural_history", "Global", 4, 2, "hard"),
    ("cambrian-explosion", "Cambrian explosion of animals", "Most major animal body plans appear in a geologically brief burst.", {"amount": 540, "unit": "mya"}, "prehistory", "natural_history", "Global", 5, 4, "medium"),
    ("tiktaalik", "Tiktaalik bridges fish and tetrapods", "A fossil fish with limb-like fins records the move toward land vertebrates.", {"amount": 375, "unit": "mya"}, "prehistory", "natural_history", "Global", 4, 3, "hard"),
    ("pangea", "Pangaea is assembled", "Earth’s continents unite in a supercontinent that shapes climate and life.", {"amount": 300, "unit": "mya"}, "prehistory", "natural_history", "Global", 5, 4, "medium"),
    ("first-dinosaurs", "Earliest dinosaurs appear", "A new reptile group begins its long rise after earlier extinctions.", {"amount": 230, "unit": "mya"}, "prehistory", "natural_history", "Global", 4, 4, "medium"),
    ("birds-from-dinosaurs", "Birds evolve from dinosaurs", "Feathered theropods open the lineage that becomes modern birds.", {"amount": 150, "unit": "mya"}, "prehistory", "natural_history", "Global", 5, 4, "medium"),
    ("asteroid-chicxulub", "Chicxulub impact", "An asteroid strike helps end the non-avian dinosaurs’ reign.", {"amount": 66, "unit": "mya"}, "prehistory", "natural_history", "Global", 5, 5, "easy"),
    ("hominins-bipedal", "Early hominins walk upright", "Bipedal apes in Africa begin the human evolutionary story.", {"amount": 4, "unit": "mya"}, "prehistory", "natural_history", "Africa", 5, 4, "medium"),
    ("stone-tools-oldowan", "Oldowan stone tools appear", "Simple flaked tools mark a leap in hominin technology.", {"amount": 2.6, "unit": "mya"}, "prehistory", "natural_history", "Africa", 4, 3, "hard"),
    ("control-of-fire", "Habitual use of fire by humans", "Cooking and warmth reshape diet, range, and social life.", {"amount": 400, "unit": "kya"}, "prehistory", "natural_history", "Africa", 5, 4, "medium"),
    ("lascaux", "Lascaux cave paintings", "Ice Age artists fill a French cave with vivid animal scenes.", {"amount": 17, "unit": "kya"}, "prehistory", "culture", "Europe", 5, 5, "easy"),
    ("gobekli-tepe", "Göbekli Tepe’s stone circles rise", "Hunter-gatherers raise monumental carved pillars before farming villages.", {"amount": 11.5, "unit": "kya"}, "prehistory", "culture", "Asia", 5, 3, "hard"),
    ("catalhoyuk", "Çatalhöyük is occupied", "A dense early town shows settled life without classic streets or palaces.", {"amount": 9, "unit": "kya"}, "prehistory", "culture", "Asia", 4, 3, "hard"),
    ("jericho-walls", "Jericho’s early fortifications", "One of the earliest walled settlements rises in the Jordan Valley.", {"amount": 10, "unit": "kya"}, "prehistory", "politics", "Asia", 4, 3, "hard"),
]


def answer_from(when: dict) -> dict:
    if "year" in when:
        return {"year": when["year"], "era": when.get("era", "CE")}
    return {"amount": when["amount"], "unit": when["unit"]}


def main() -> None:
    blocked = blocked_titles()
    path, batch_n = next_batch_path()
    prompts = []
    skipped = 0
    for slug, title, significance, when, era, typ, region, imp, pop, diff in CANDIDATES:
        if norm(title) in blocked or norm(f"{title}. {significance}") in blocked:
            skipped += 1
            continue
        answer = answer_from(when)
        # Human-readable answer label for the rater UI
        if "year" in answer:
            label = f"{answer['year']} {'BCE' if answer.get('era') == 'BCE' else 'CE'}"
        else:
            label = f"{answer['amount']} {answer['unit']}"
        prompts.append(
            {
                "id": f"prompt-cand{batch_n}-{slug}",
                "eventId": f"evt-cand{batch_n}-{slug}",
                "fromCandidate": f"cand{batch_n}-{slug}",
                "eventTitle": title,
                "prompt": f"{title.rstrip('.')}. {significance}",
                "significance": significance,
                "answer": {**answer, "label": label},
                "era": era,
                "type": typ,
                "region": region,
                "importance": imp,
                "popularity": pop,
                "phrasing": "plain_sentence",
                "difficulty": diff,
                "status": "draft",
            }
        )

    # Difficulty mix among kept items
    counts = {"easy": 0, "medium": 0, "hard": 0}
    for p in prompts:
        counts[p["difficulty"]] = counts.get(p["difficulty"], 0) + 1

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "style": "plain_sentence_significance_first",
        "batch": f"batch{batch_n}",
        "count": len(prompts),
        "skippedAlreadySeen": skipped,
        "difficultyCounts": counts,
        "guidance": "Fresh production-pool batch; excludes titles already rated or present in earlier candidate files.",
        "prompts": prompts,
    }
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(prompts)} prompts -> {path}")
    print(f"Skipped {skipped} already-seen titles.")
    print(
        f"Mix: easy {counts['easy']} · medium {counts['medium']} · hard {counts['hard']}"
    )
    print("Next:")
    print("  python scripts/rate_production_pool.py")


if __name__ == "__main__":
    main()
