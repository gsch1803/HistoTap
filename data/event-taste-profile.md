# HistoTap event taste profile

Durable prose for humans. The generator reads the distilled pack at
[`data/generator/taste-pack.json`](./generator/taste-pack.json) — keep them in sync via
`npm run distill:feedback` after fetching rater feedback.

- Pack version: **3**
- Updated: **2026-12-16**
- Feedback source: data/rater-feedback.json

## North star

Pick events with the most impact and significance in forming the world as we know it today.

## Rubric

- Scale — many lives, polities, daily systems, or biosphere/climate/species set that still shapes today
- Structural consequence — borders, regimes, tech baselines, social orders, or lasting Earth/human baselines change afterward
- Canonical status — a date a well-read player might recognize or feel they should know
- Datable moment — crisp year or tight range; one datable world-event per shock
- Human twist (seasoning only) — sticky scene/irony/name-hook after the above clear the bar

## Hard yes

- Canonical geopolitics and era-defining battles (prompt must center true significance)
- System-changing tech/energy/materials (steam, cheap iron/coke, transistor, nylon invention, AC, GPS)
- Foundational ancient/state/monument moments with clear significance (Justinian Code, Edict of Milan, Library of Alexandria as institution)
- Crisp invention / dated-first frames (compass, gunpowder, paper in China; Gutenberg; zero-as-number; irrigation; bread; clothes; wheel; pottery; sail; atlatl; bow/arrow; stone tools; dated fire)
- Science as dated world-model updates (acceptance/publication over discovery theater)
- Natural-history structural turns: planetary shocks (one event per shock), scale-named extinctions, evolutionary milestones
- Ice Age / landscape turns (Snowball peak not thaw; LGM; Younger Dryas; Doggerland; Sahara desiccation; Britain island; Missoula; Toba bottleneck)
- Early dispersals (Out of Africa, Australia/Sahul, H. erectus) with familiar place names
- First domestication + wild ancestor/location when interesting
- Lasting-weight disasters (Vesuvius with volcanic burial clear; Black Death; Irish potato blight)
- Exchange/infra with structural permanence (canals, Silk Road, sweet potato reaches Polynesia as crop/exchange, Rosetta trilingual, Harrison chronometer with longitude-at-sea defined)
- Non-Western high-impact moments; tech/energy firsts over congress diplomacy

## Hard no

- Anecdote-only etymology, soft folk ironies, soft institutional firsts without structural weight
- Celebrity/pop; near-dupes; specialist skirmishes; obscure battles; geologic stage bookends
- Discovery/naming/fraud theater (Lucy/Taung finds; Neanderthal naming; cave art as art/acceptance; Chicxulub-as-crater-discovery; Clovis label; hobbit/Denisovan finds; Piltdown)
- Same-date shock satellites (K–Pg winter/asteroid family/birds-survive; Deccan Traps / K–Pg clay)
- Species-range or lifespan spans as events
- Year-in-the-name climate labels (8.2 ka); undated terrace ag; too-broad taxa; vague undatable culture; Holocene-as-epoch labeling
- Secondary rock fingerprints as the event (BIF / rust layers)
- Thera/Santorini/Minoan; too-modern disasters (Haiti 2010); late biotech (CRISPR)
- Bureaucracy declarations; niche admin (Domesday, double-entry)
- Multi-century/decade-vague turns; Columbian Exchange-as-start (prefer Columbus discovery); Pax Romana-as-start (prefer Roman Empire peak territorial control)
- Niche domestication (reindeer); Chinese woodblock; Korean metal type; nylon stockings debut; daguerreotype announcement; origin of life; sewing needle (prefer clothes); exploration-framed Polynesia expansion
- Skip obscure / specialist events without clear canonical status for a well-read player (not niche battles, minor admin, or specialist-only science).
- Do not frame big transitions via obscure proxies (e.g. first spore fossils on continents) — use the recognizable milestone (e.g. evolution of ferns / plants colonize land via a familiar landmark).
- Skip ‘first spore fossils’ style proxies — prefer a recognizable plant milestone (e.g. evolution of ferns / plants colonize land).

## Prompt guidance

- Cue the event; explain if name isn't self-clarifying; convey significance; precise and efficient; no purposeless phrasing
- NEVER use em dashes (—); use commas, parentheses, or separate sentences
- No vague filler trailing clauses; no trailing ', as the earliest…' style
- No date-referencing comparisons ('centuries before X')
- Avoid 'clearly' and weasel words; avoid 'first invented' (prefer invented / first made/produced)
- Prefer ~ over 'about' for quantities
- Extinctions: include scale + 'all' where appropriate
- Unpopular events MUST include what happened AND why it matters
- Lead with scale/impact or a plain direct question; punchy grammar
- Clarify human ancestors as human ancestors / our ancestors
- Prefer familiar place names (Australia over Sahul); full names when helpful
- Invention: clear framing; include where without implying invented earlier elsewhere
- Print → Gutenberg only; photography → oldest surviving photograph
- Domestication: first domestication explicit + wild ancestor/location when interesting
- Liked wording is locked as a mold for NEW events next batch — do not near-dupe liked prompts
- Drop trailing significance clauses that are filler or awkward (e.g. Magellan ‘proving Earth could be sailed around’, dog ‘earliest lasting human–animal partnership’); keep wording plain and natural.
- Emphasize the milestone itself with words like ‘first’ when apt (e.g. ‘When did Faraday first demonstrate electromagnetic induction?’).
- Prefer concrete familiar nouns (say ‘coal deposits’, not ‘coal seams that later fueled the Industrial Revolution’).
- Avoid trailing ‘, creating…’ / ‘, proving…’ / ‘, the principle behind…’ filler tails unless they add a necessary definition.
- For Carboniferous coal forests, prefer ‘coal deposits’ — not ‘coal seams that later fueled the Industrial Revolution’.
- Dog domestication: keep ‘first domesticated from wolves’; drop awkward ‘earliest lasting human–animal partnership’ tails.
- Augustus principate: rewrite the prompt (event is fine) — plain principate milestone, no vague ‘lasting imperial monarchy’ filler.
- Circumnavigation prompts: stop at the first circumnavigation milestone — no ‘proving Earth could be sailed around’ filler.
- Faraday induction: prefer ‘When did Faraday first demonstrate electromagnetic induction?’ — lead with the milestone, not a long ‘principle behind…’ tail.

## Weak framing / rewrite cues

- Ancient law/edict/creed needs real structural significance; never literacy-only; never assume Nicene Creed known
- Domestication: make FIRST explicit; wild ancestor/location; no olive-oil filler; no tuber jargon; fix grammar
- Extinctions need lasting weight + explicit scale
- Pompeii: volcanic eruption buried towns must be clear
- Define jargon in-question (C4, chloroplasts=sunlight→usable energy, sorghum what+why, chronometer/longitude-at-sea, Snowball, PETM, amniotic egg)
- Snowball: prefer peak over thaw; Darby coke as invention of cheap iron smelting
- Augustus / Roman principate: event is fine; rewrite the prompt — drop vague ‘lasting imperial monarchy’ filler; cue the principate milestone plainly.
- Augustus principate: rewrite the prompt (event is fine) — plain principate milestone, no vague ‘lasting imperial monarchy’ filler.

## From phone rater feedback (distilled)

Bad **event** notes become avoid-rules; bad **prompt** notes become prompt guidance;
**Good** items become positive exemplars / locked prompt molds. Raw notes are not dumped here.

### Avoid (from Bad event)

- Do not frame big transitions via obscure proxies (e.g. first spore fossils on continents) — use the recognizable milestone (e.g. evolution of ferns / plants colonize land via a familiar landmark).
- Skip ‘first spore fossils’ style proxies — prefer a recognizable plant milestone (e.g. evolution of ferns / plants colonize land).

### Prompt adjustments (from Bad prompt)

- Drop trailing significance clauses that are filler or awkward (e.g. Magellan ‘proving Earth could be sailed around’, dog ‘earliest lasting human–animal partnership’); keep wording plain and natural.
- Emphasize the milestone itself with words like ‘first’ when apt (e.g. ‘When did Faraday first demonstrate electromagnetic induction?’).
- Prefer concrete familiar nouns (say ‘coal deposits’, not ‘coal seams that later fueled the Industrial Revolution’).
- Avoid trailing ‘, creating…’ / ‘, proving…’ / ‘, the principle behind…’ filler tails unless they add a necessary definition.
- For Carboniferous coal forests, prefer ‘coal deposits’ — not ‘coal seams that later fueled the Industrial Revolution’.
- Dog domestication: keep ‘first domesticated from wolves’; drop awkward ‘earliest lasting human–animal partnership’ tails.
- Augustus principate: rewrite the prompt (event is fine) — plain principate milestone, no vague ‘lasting imperial monarchy’ filler.
- Circumnavigation prompts: stop at the first circumnavigation milestone — no ‘proving Earth could be sailed around’ filler.
- Faraday induction: prefer ‘When did Faraday first demonstrate electromagnetic induction?’ — lead with the milestone, not a long ‘principle behind…’ tail.

### Weak framing / rewrite cues

- Augustus / Roman principate: event is fine; rewrite the prompt — drop vague ‘lasting imperial monarchy’ filler; cue the principate milestone plainly.
- Augustus principate: rewrite the prompt (event is fine) — plain principate milestone, no vague ‘lasting imperial monarchy’ filler.

### Positive exemplars (from Good)

- Potato is first domesticated in the Andes
- Cleisthenes reorganizes Athens into a democratic citizen state
- Container shipping standardizes global trade logistics
- GPS becomes available for civilian navigation

### Locked prompt molds (from Good)

- When was the potato first domesticated in the Andes?
- When did Cleisthenes reorganize Athens into a democratic citizen state?
- When did container shipping standardize cargo handling worldwide?
- When did precise GPS become available for civilian use?
