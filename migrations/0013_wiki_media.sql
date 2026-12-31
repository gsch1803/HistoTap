-- Wikipedia article URL + candidate images for queue/bank cards.
-- Additive only. Worker ensureWikiMediaSchema also applies these ALTERs.

ALTER TABLE prompt_queue_cards ADD COLUMN wiki_status TEXT;
ALTER TABLE event_bank ADD COLUMN wiki_status TEXT;

CREATE INDEX IF NOT EXISTS idx_prompt_queue_cards_wiki_status
  ON prompt_queue_cards (wiki_status);
