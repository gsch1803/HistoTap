-- Committed bank-built (and today-only fallback) game days beyond static schedule.json.
-- Additive only. Worker self-heal also creates/alters these.

CREATE TABLE IF NOT EXISTS committed_schedule (
  puzzle_number INTEGER PRIMARY KEY,
  event_ids_json TEXT NOT NULL,
  events_json TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'bank',
  unreviewed_ids_json TEXT NOT NULL DEFAULT '[]',
  meta_json TEXT NOT NULL DEFAULT '{}',
  committed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_committed_schedule_committed
  ON committed_schedule (committed_at);

-- Optional markers on unreviewed cards used in a fallback game day (review queue still shows them).
-- Applied via Worker ALTER self-heal when the table already exists from 0009.
