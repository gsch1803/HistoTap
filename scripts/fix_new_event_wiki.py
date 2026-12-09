#!/usr/bin/env python3
"""Attach real Wikipedia sources to imported prompt events, then fetch pageimages."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
UA = "HistoTapDev/1.0 (local educational static game; wikipedia pageimage fetch)"

# event id -> Wikipedia article title (URL-decoded /wiki/ name)
WIKI = {
    "evt-earth-forms": "History_of_Earth",
    "evt-origin-of-life": "Abiogenesis",
    "evt-eukaryotes": "Eukaryote",
    "evt-ediacaran-multicellular": "Ediacaran_biota",
    "evt-cambrian-explosion": "Cambrian_explosion",
    "evt-land-plants": "Evolutionary_history_of_plants",
    "evt-animals-on-land": "Terrestrialization",
    "evt-tetrapods": "Tetrapod",
    "evt-end-permian": "Permian–Triassic_extinction_event",
    "evt-homo-sapiens": "Homo_sapiens",
    "evt-out-of-africa": "Recent_African_origin_of_modern_humans",
    "evt-agriculture": "Neolithic_Revolution",
    "evt-writing": "History_of_writing",
    "evt-axial-buddha": "Gautama_Buddha",
    "evt-axial-confucius": "Confucius",
    "evt-persian-empire": "Achaemenid_Empire",
    "evt-classical-athens-democracy": "Athenian_democracy",
    "evt-alexander": "Alexander_the_Great",
    "evt-qin-unify-china": "Qin_dynasty",
    "evt-roman-empire-peak-or-augustus": "Augustus",
    "evt-jesus-christianity": "Jesus",
    "evt-constantine-christian-empire": "Constantine_the_Great",
    "evt-fall-western-rome": "Fall_of_the_Western_Roman_Empire",
    "evt-justinian-plague": "Plague_of_Justinian",
    "evt-islam-begins": "History_of_Islam",
    "evt-abbasid-baghdad": "Abbasid_Caliphate",
    "evt-charlemagne": "Charlemagne",
    "evt-norman-conquest": "Norman_Conquest",
    "evt-mongol-empire": "Mongol_Empire",
    "evt-black-death": "Black_Death",
    "evt-printing-press": "Printing_press",
    "evt-fall-constantinople": "Fall_of_Constantinople",
    "evt-columbian-exchange": "Columbian_exchange",
    "evt-protestant-reformation": "Reformation",
    "evt-scientific-revolution": "Scientific_Revolution",
    "evt-industrial-revolution": "Industrial_Revolution",
    "evt-american-independence": "United_States_Declaration_of_Independence",
    "evt-french-revolution": "French_Revolution",
    "evt-ww1": "World_War_I",
    "evt-russian-revolution": "Russian_Revolution",
    "evt-ww2-end-un": "United_Nations",
    "evt-decolonization": "Decolonization",
    "evt-moon-landing": "Apollo_11",
    "evt-berlin-wall-fall": "Fall_of_the_Berlin_Wall",
    "evt-moon-forms": "Giant-impact_hypothesis",
    "evt-photosynthesis": "Photosynthesis",
    "evt-vertebrates": "Vertebrate",
    "evt-mammal-origins": "Evolution_of_mammals",
    "evt-flowering-plants": "Flowering_plant",
    "evt-primates": "Primate",
    "evt-holocene-begins": "Holocene",
    "evt-control-of-fire": "Control_of_fire_by_early_humans",
    "evt-homo-erectus-dispersal": "Homo_erectus",
    "evt-dog-domestication": "Domestication_of_the_dog",
    "evt-horse-domestication": "Domestication_of_the_horse",
    "evt-bronze-metallurgy": "Bronze_Age",
    "evt-wheel": "Wheel",
    "evt-phoenician-alphabet": "Phoenician_alphabet",
    "evt-iron-smelting": "Iron_Age",
    "evt-han-china": "Han_dynasty",
    "evt-silk-roads": "Silk_Road",
    "evt-paper-china": "History_of_paper",
    "evt-justinian-code": "Corpus_Juris_Civilis",
    "evt-gunpowder-warfare": "Gunpowder",
    "evt-zero-numeral": "0",
    "evt-inca-empire": "Inca_Empire",
    "evt-aztec-mexica": "Aztec_Empire",
    "evt-atlantic-slave-trade": "Atlantic_slave_trade",
    "evt-voc-joint-stock": "Dutch_East_India_Company",
    "evt-enlightenment": "Age_of_Enlightenment",
    "evt-steam-engine": "Steam_engine",
    "evt-abolition-britain": "Slave_Trade_Act_1807",
    "evt-meiji-restoration": "Meiji_Restoration",
    "evt-germ-theory": "Germ_theory_of_disease",
    "evt-darwin-evolution": "On_the_Origin_of_Species",
    "evt-electric-power": "Electrification",
    "evt-telegraph-global": "Transatlantic_telegraph_cable",
    "evt-scramble-africa": "Scramble_for_Africa",
    "evt-powered-flight": "Wright_brothers",
    "evt-penicillin": "Penicillin",
    "evt-dna-structure": "Discovery_of_the_structure_of_DNA",
    "evt-sputnik": "Sputnik_1",
    "evt-prc-1949": "Proclamation_of_the_People's_Republic_of_China",
    "evt-india-independence": "Indian_Independence_Act_1947",
    "evt-green-revolution": "Green_Revolution",
    "evt-internet": "Internet",
}


def urlopen_retry(req: urllib.request.Request, timeout: int = 60, tries: int = 6):
    delay = 2.0
    last = None
    for _ in range(tries):
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as ex:
            last = ex
            if ex.code not in (429, 503):
                raise
            time.sleep(delay)
            delay = min(40.0, delay * 1.7)
        except urllib.error.URLError as ex:
            last = ex
            time.sleep(delay)
            delay = min(40.0, delay * 1.7)
    raise last  # type: ignore[misc]


def fetch_pageimage(title: str) -> dict | None:
    q = urllib.parse.urlencode(
        {
            "action": "query",
            "titles": title.replace("_", " "),
            "prop": "pageimages|info",
            "inprop": "url",
            "format": "json",
            "pithumbsize": 900,
            "pilicense": "any",
            "redirects": 1,
        }
    )
    req = urllib.request.Request(
        "https://en.wikipedia.org/w/api.php?" + q,
        headers={"User-Agent": UA},
    )
    with urlopen_retry(req) as resp:
        data = json.load(resp)
    pages = data.get("query", {}).get("pages", {})
    for page in pages.values():
        if "missing" in page:
            return {"missing": True, "title": title}
        thumb = page.get("thumbnail", {})
        return {
            "thumb": thumb.get("source"),
            "title": page.get("title") or title.replace("_", " "),
            "fullurl": page.get("fullurl"),
            "missing": False,
        }
    return None


def main() -> None:
    path = ROOT / "data" / "events.json"
    events = json.loads(path.read_text(encoding="utf-8"))
    out_dir = ROOT / "media" / "events"
    out_dir.mkdir(parents=True, exist_ok=True)

    ok, fail, linked = [], [], []
    for e in events:
        eid = e["id"]
        if eid not in WIKI:
            continue
        title = WIKI[eid]
        pretty = title.replace("_", " ")
        e["source"] = {
            "title": f"{pretty} — Wikipedia",
            "url": f"https://en.wikipedia.org/wiki/{urllib.parse.quote(title)}",
        }
        linked.append(eid)

        dest = out_dir / f"{eid}.jpg"
        if e.get("image") and dest.exists():
            # refresh source only
            continue
        try:
            time.sleep(1.2)
            info = fetch_pageimage(title)
            if not info or info.get("missing") or not info.get("thumb"):
                fail.append((eid, f"no pageimage for {title}"))
                print("NOIMG", eid, title)
                continue
            if info.get("fullurl"):
                e["source"]["url"] = info["fullurl"]
                e["source"]["title"] = f"{info['title']} — Wikipedia"
            img_req = urllib.request.Request(info["thumb"], headers={"User-Agent": UA})
            with urlopen_retry(img_req, timeout=90) as resp:
                raw = resp.read()
            im = Image.open(BytesIO(raw)).convert("RGB")
            w, h = im.size
            if w > 900:
                im = im.resize((900, int(h * 900 / w)), Image.Resampling.LANCZOS)
            im.save(dest, "JPEG", quality=78, optimize=True)
            e["image"] = {
                "src": f"media/events/{eid}.jpg",
                "alt": e.get("event") or info.get("title") or eid,
                "credit": f"Wikipedia — {info.get('title') or pretty}",
            }
            ok.append(eid)
            print("OK", eid, dest.stat().st_size)
        except Exception as ex:  # noqa: BLE001
            fail.append((eid, str(ex)))
            print("FAIL", eid, ex)

    path.write_text(json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("---")
    print("linked", len(linked), "images_ok", len(ok), "fail", len(fail))
    for item in fail:
        print("FAIL", item)


if __name__ == "__main__":
    main()
