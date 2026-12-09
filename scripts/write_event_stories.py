#!/usr/bin/env python3
"""Replace placeholder reveal anecdotes with real short stories."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
path = ROOT / "data" / "events.json"

# ~40–60 word reveal anecdotes (plain ASCII).
STORIES = {
    "evt-earth-forms": "In the young solar system, colliding planetesimals built Earth through runaway accretion. Heat from impacts and radioactive decay left a molten world that later cooled a crust, oceans, and the long runway for chemistry that became life.",
    "evt-origin-of-life": "Sometime after the planet cooled enough for liquid water, chemistry crossed into biology. Self-copying molecules and early cells left no neat fossils, but every living lineage today still traces back to that first living system.",
    "evt-eukaryotes": "A once-in-evolution merger put one microbe inside another. The guest became mitochondria, the host gained a nucleus, and that partnership unlocked the energy budget behind plants, animals, and fungi.",
    "evt-ediacaran-multicellular": "Before shells and teeth, soft quilted organisms carpeted seafloors in the Ediacaran. They show life could grow large and complex well before the Cambrian's armored zoo took over.",
    "evt-cambrian-explosion": "In a geologically short window, oceans filled with segmented bodies, eyes, shells, and predators. Most animal blueprints still in use today appear in this Cambrian radiation of body plans.",
    "evt-land-plants": "Green algae relatives crept onto damp shores and stayed. Roots, cuticles, and spores let plants colonize continents, building soils and pumping oxygen while inventing terrestrial ecosystems from bare rock up.",
    "evt-animals-on-land": "Arthropods and later vertebrates followed plants onto dry ground. Once food webs left the water for good, continents stopped being empty stages and became living theaters of predation and partnership.",
    "evt-tetrapods": "Lobe-finned fish with sturdy limbs pushed into shallow swamps. Those early tetrapods did not leap into modern frogs overnight, but they founded the dynasty of amphibians, reptiles, birds, and mammals.",
    "evt-end-permian": "Volcanic winters, acid oceans, and collapsed food webs wiped out most marine species. The end-Permian die-off remains Earth's worst known extinction and cleared the board for the Mesozoic world.",
    "evt-homo-sapiens": "In Africa, fossils and genetics converge on anatomically modern humans. From that homeland our species spread, carrying language, tools, and the ancestry of every person alive today.",
    "evt-out-of-africa": "Small groups of Homo sapiens left Africa and entered Eurasia. Their descendants met archaic humans, adapted to new climates, and eventually peopled lands from Australia to the Americas.",
    "evt-agriculture": "People began planting and herding instead of only foraging. Surpluses supported villages, specialists, and eventually states—the Neolithic turn that made dense civilization possible.",
    "evt-writing": "Accountants marking grain and silver invented lasting symbols. Writing let laws, debts, and stories outlive a single memory, and turned administration into something that could compound across generations.",
    "evt-axial-buddha": "Siddhartha Gautama taught a path through suffering that disciples carried across Asia. Buddhism grew from a regional teaching into a world religion shaping art, politics, and daily practice for millions.",
    "evt-axial-confucius": "Kongzi's sayings on ritual, family, and virtuous rule became a curriculum for officials. Confucian ethics stiffened East Asian government for centuries through exams, hierarchy, and moral rhetoric.",
    "evt-persian-empire": "Cyrus and his heirs stitched peoples from the Indus to the Aegean under satraps and royal roads. The Achaemenid system showed how a multiethnic empire could tax, move armies, and still leave local customs standing.",
    "evt-classical-athens-democracy": "In Athens, male citizens debated war and law in the assembly. The experiment was narrow and slave-holding, yet it coined a political vocabulary—democracy, demagogue, ostracism—that never quite left the stage.",
    "evt-alexander": "Alexander smashed Persia and planted Greek-speaking cities across Egypt and Asia. After his death the Hellenistic kingdoms kept that hybrid world humming with trade, science, and rival kings.",
    "evt-qin-unify-china": "Qin armies crushed the Warring States and imposed one script, axle width, and legal code. The dynasty was brief, but its template of centralized empire haunted Chinese politics for two millennia.",
    "evt-roman-empire-peak-or-augustus": "Octavian ended civil war as Augustus and wrapped the Mediterranean in imperial peace. Roads, law, and legions outlasted him, leaving Europe and North Africa a Roman skeleton under later kingdoms.",
    "evt-jesus-christianity": "A Jewish teacher in Roman Judea gathered followers who proclaimed him risen. Their movement, at first tiny, became a world religion that remade empires, calendars, and moral imagination.",
    "evt-constantine-christian-empire": "Constantine backed Christianity from the throne after seeing a political and spiritual opportunity. What had been a persecuted sect gained basilicas, councils, and the machinery of imperial favor.",
    "evt-fall-western-rome": "In 476 the last western emperor was deposed; Gothic and other kingdoms took the provinces. Classical Mediterranean unity in the West dissolved into medieval patchworks that still claimed Rome's ghost.",
    "evt-justinian-plague": "Ships and fleas carried Yersinia into Justinian's Mediterranean. The first recorded bubonic pandemic killed huge numbers, emptied fields, and strained the empire's tax and military recovery.",
    "evt-islam-begins": "In Arabia, Muhammad's community formed around revelation and the Hijra. Within decades, conquest and conversion built a faith and polity stretching far beyond the peninsula.",
    "evt-abbasid-baghdad": "The Abbasids raised Baghdad as a round city of canals, markets, and libraries. Translation houses and courts pulled Greek, Persian, and Indian learning into an Islamic golden age of science and letters.",
    "evt-charlemagne": "Crowned emperor in 800, Charlemagne welded Frankish power to Christian Rome's memory. His realm fractured later, but the idea of a western emperor shaped medieval politics for centuries.",
    "evt-norman-conquest": "In 1066 William's Normans seized England at Hastings. A new aristocracy, Domesday survey, and French-tinged English remade the kingdom's language, land law, and ties to the Continent.",
    "evt-mongol-empire": "Under Genghis Khan and his heirs, Mongol cavalry built the largest contiguous land empire in history. Terror and the Pax Mongolica moved goods, germs, and ideas across Eurasia at new speed.",
    "evt-black-death": "Mid-14th-century plague killed perhaps a third of Europe and ravaged Afro-Eurasia. Labor shortages, flagellant piety, and shaken authority followed the carts of the dead.",
    "evt-printing-press": "Gutenberg's movable metal type made books cheap enough to multiply. Pamphlets fueled the Reformation, scientific tables spread faster, and literacy stopped being a scribal monopoly.",
    "evt-fall-constantinople": "Ottoman cannons breached the Theodosian Walls in 1453. Byzantium ended; Mehmet II's capital became a new imperial hub linking Europe, Asia, and the Islamic world.",
    "evt-columbian-exchange": "After 1492, crops, animals, people, and pathogens crossed the Atlantic both ways. Maize and potatoes remade Old World diets while disease devastated Indigenous Americas and silver juiced global trade.",
    "evt-protestant-reformation": "Luther's protest against indulgences cracked Western Christendom. Wars, vernacular Bibles, and confessional states followed as Europe learned to live—and fight—with rival churches.",
    "evt-scientific-revolution": "From Copernicus to Newton, thinkers rebuilt nature on math and experiment. Telescopes, anatomy theaters, and royal societies challenged ancient authority with repeatable measurement.",
    "evt-industrial-revolution": "Coal, steam, and factories turned Britain first into a workshop of the world. Cities swelled, clocks ruled labor, and fossil carbon began rewriting climate as well as wealth.",
    "evt-american-independence": "In 1776 colonists declared rights against a king and published a break-up letter to empire. The republic that followed became a template—and a warning—for later revolutions.",
    "evt-french-revolution": "Paris crowds and reformers toppled the Bourbon monarchy and proclaimed universal rights. Terror, Napoleon, and nationalism spilled from France across Europe for a generation.",
    "evt-ww1": "Assassination in Sarajevo pulled alliances into industrial slaughter. Empires cracked, women entered factories, and the short twentieth century of mass war and ideology began in the trenches.",
    "evt-russian-revolution": "In 1917 soviets and Bolsheviks overthrew the tsar and then the provisional government. The Soviet state that emerged exported a revolutionary model and a long Cold War rivalry.",
    "evt-ww2-end-un": "Allied victory in 1945 crushed fascism and unveiled nuclear weapons. The United Nations and bipolar US-Soviet order framed the uneasy peace that followed.",
    "evt-decolonization": "After 1945, Asian and African colonies forced Europe to let go. New flags rose amid partitions, Cold War meddling, and debates over what sovereignty would mean in practice.",
    "evt-moon-landing": "On 20 July 1969, Armstrong and Aldrin stepped onto the Sea of Tranquility while the world watched on television. Apollo 11 turned Cold War rivalry into footprints and a plaque on another world.",
    "evt-berlin-wall-fall": "In November 1989, East German borders opened and crowds climbed the Wall with hammers. Concrete that had split a city became souvenirs as the Cold War's European front crumbled.",
    "evt-moon-forms": "A Mars-sized body likely smashed early Earth and flung debris into orbit. That debris became the Moon, whose pull still steadies Earth's tilt and drives the tides life evolved beside.",
    "evt-photosynthesis": "Cells learned to catch sunlight and spit out oxygen. Over eons that waste gas rusted the planet and built the atmosphere that later animals would breathe.",
    "evt-vertebrates": "Jawless then jawed fish hardened a backbone and skull. That vertebrate toolkit swam, walked, and flew its way into almost every niche on Earth.",
    "evt-mammal-origins": "Small, warm-blooded, furry creatures nursed young in the shadow of dinosaurs. When the big reptiles fell, mammals inherited the day shift and eventually produced primates—and us.",
    "evt-flowering-plants": "Flowers and fruits recruited insects and animals as partners. Angiosperms raced across the Cretaceous landscape, remaking forests, grasslands, and the diets of everything that ate them.",
    "evt-primates": "Grasping hands, forward-facing eyes, and curious brains marked early primates in the trees. That lineage later produced monkeys, apes, and the bipedal experiment called humanity.",
    "evt-holocene-begins": "As ice sheets retreated, climates warmed into the Holocene's relative stability. That milder stage became the backdrop for farming, cities, and the entire written human story.",
    "evt-control-of-fire": "Hearths let humans cook, ward off predators, and claim the night. Fire stretched diets and social hours, a technological edge no other ape matched.",
    "evt-homo-erectus-dispersal": "Long before sapiens, Homo erectus walked out of Africa into Eurasia. Their handaxes and fire use mark the first far-flung human colonization of temperate worlds.",
    "evt-dog-domestication": "Wolves that could stand human camps became dogs. The partnership sharpened hunts, guarded sleep, and left paw prints beside ours from the Ice Age onward.",
    "evt-horse-domestication": "Steppe riders turned horses into engines of war and travel. Cavalry and carts shrank distances and raised empires that lived at the speed of a gallop.",
    "evt-bronze-metallurgy": "Mixing copper with tin made harder tools and brighter weapons. Bronze Age states rose on that metallurgical edge—and fell when trade in tin faltered.",
    "evt-wheel": "A rotating disk under a load changed everything that needed moving. Carts, potter's wheels, and later gears turned the wheel into civilization's favorite shortcut.",
    "evt-phoenician-alphabet": "Levantine traders pared writing down to a few dozen letters. That alphabet hopped to Greeks and Romans and still underwrites much of the world's literacy.",
    "evt-iron-smelting": "Bloomery furnaces made iron cheaper than bronze for common tools. Farmers and foot soldiers gained metal that elites could no longer fully monopolize.",
    "evt-han-china": "The Han stabilized rule after Qin's shock therapy, blending bureaucracy with Confucian schooling. Their imperial pattern—exams, granaries, frontier walls—set expectations for later dynasties.",
    "evt-silk-roads": "Caravans and ships linked Chang'an to the Mediterranean. Silk, spices, scriptures, and smallpox all rode those routes, tying Eurasia's fortunes together.",
    "evt-paper-china": "Chinese artisans turned bark and rags into a light writing sheet. Paper rode west with trade, multiplying records long before European printing presses hummed.",
    "evt-justinian-code": "Justinian's jurists combed centuries of Roman law into the Corpus Juris Civilis. Medieval universities and modern codes still drink from that compiled spring.",
    "evt-gunpowder-warfare": "Chinese recipes for powder met European metalwork and castles cracked. Guns and artillery ended the knight's monopoly and forced states to master expensive firepower.",
    "evt-zero-numeral": "Indian mathematicians treated nothing as a number in a place-value system. Zero made algorithms practical, and merchants and scientists never looked back.",
    "evt-inca-empire": "From Cuzco, Inca rulers knitted Andes valleys with roads, storehouses, and mit'a labor. Quipu cords kept accounts in a mountain empire without alphabetic writing.",
    "evt-aztec-mexica": "The Mexica built Tenochtitlan on a lake and levied tribute across central Mexico. Their dense capital stunned the Spaniards who arrived on the eve of catastrophe.",
    "evt-atlantic-slave-trade": "European ships packed enslaved Africans into a triangular trade feeding sugar and cotton. The human cost remade demographics on three continents and built New World wealth on coercion.",
    "evt-voc-joint-stock": "Dutch investors pooled capital into the VOC, a corporation with armies and colonies. Joint stock turned distant spice wars into shares you could sell in Amsterdam.",
    "evt-enlightenment": "Salons and pamphlets elevated reason, rights, and suspicion of absolute kings. Those ideas hopped the Atlantic into constitutions—and into revolutions that tested them violently.",
    "evt-steam-engine": "Newcomen and Watt engines pumped mines then drove mills. Heat became rotary motion, and factories learned to run past the limits of muscle, wind, and water.",
    "evt-abolition-britain": "Britain outlawed the slave trade in 1807 after decades of campaigning. The Act did not free all empire slaves overnight, but it marked a turn in Atlantic law and morality.",
    "evt-meiji-restoration": "In 1868 reformers toppled the shogunate and raced to industrialize. Within a generation Japan fielded modern armies and sat at the great-power table.",
    "evt-germ-theory": "Pasteur, Koch, and others proved microbes cause disease. Antisepsis, vaccines, and clean water followed, collapsing death rates that had seemed like fate.",
    "evt-darwin-evolution": "Darwin's Origin offered natural selection as life's branching logic. Biology gained a unifying story, and humans had to rethink their place among the animals.",
    "evt-electric-power": "Dynamos and grids pushed current into homes and factories. Night shifts, streetlights, and motors rewired daily life as thoroughly as steam had a century before.",
    "evt-telegraph-global": "Undersea cables carried Morse across oceans in minutes. Empires and markets suddenly shared a nervous system, for better news and faster panic.",
    "evt-scramble-africa": "At Berlin and on the ground, European powers carved Africa into colonies. Borders drawn for extraction ignored peoples and still shape conflicts and states today.",
    "evt-powered-flight": "At Kitty Hawk the Wrights kept a powered flyer aloft. Air mail, bombers, and jetliners followed from that sandy twelve-second hop.",
    "evt-penicillin": "Fleming's mold and wartime production lines yielded antibiotics. Childbed fever and infected wounds stopped being automatic death sentences for millions.",
    "evt-dna-structure": "Franklin's images and Watson and Crick's model showed DNA's double helix. Genetics gained a physical alphabet, and biotechnology soon learned to read and rewrite it.",
    "evt-sputnik": "In 1957 a Soviet beach-ball satellite beeped from orbit. The Space Age and a furious education-and-missile race began with that metal moon.",
    "evt-prc-1949": "Mao proclaimed the People's Republic from Tiananmen Gate. The world's most populous country entered a communist experiment that remade land, literacy, and global politics.",
    "evt-india-independence": "At midnight in 1947, British India became India and Pakistan amid Partition's migrations and massacres. The subcontinent's largest democracy was born in trauma and hope together.",
    "evt-green-revolution": "Breeders and fertilizers pushed wheat and rice yields skyward. Famines that had seemed inevitable in mid-century Asia receded for hundreds of millions—at an ecological cost still debated.",
    "evt-internet": "Packet-switched networks and shared protocols linked labs, then the planet. Isolated computers became one commons of mail, web pages, and whatever we upload next.",
}

events = json.loads(path.read_text(encoding="utf-8"))
n = 0
for e in events:
    sid = e["id"]
    if sid in STORIES:
        e["story"] = STORIES[sid]
        n += 1
    elif e.get("fromCandidate") and "Players place this turning point" in (e.get("story") or ""):
        # fallback: expand significance without the placeholder line
        sig = (e.get("significance") or e.get("event") or "").strip()
        e["story"] = (
            f"{sig} Historians still argue over exact dates and causes, "
            "but the consequences reshaped what came after in lasting ways."
        )
        n += 1

path.write_text(json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("stories written", n)
# verify moon landing
moon = next(e for e in events if e["id"] == "evt-moon-landing")
assert "Players place" not in moon["story"]
print("moon ok:", moon["story"][:80])
