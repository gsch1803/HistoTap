-- Gold bank import, declined events, ingest near-duplicate flags.
-- Additive only. Worker self-heal also creates/alters these.

-- Provenance + needs-difficulty for gold (and future sources).
-- Applied via ALTER when event_bank already exists.

CREATE TABLE IF NOT EXISTS declined_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  date_label TEXT,
  era TEXT,
  normalized_key TEXT NOT NULL,
  feedback TEXT,
  payload_json TEXT,
  declined_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_declined_events_key
  ON declined_events (normalized_key);

CREATE INDEX IF NOT EXISTS idx_declined_events_declined
  ON declined_events (declined_at);

CREATE TABLE IF NOT EXISTS gold_import_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  imported_at TEXT NOT NULL,
  report_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingest_near_duplicates (
  id TEXT PRIMARY KEY,
  batch_id TEXT,
  title TEXT NOT NULL,
  date_label TEXT,
  era TEXT,
  prompt TEXT,
  normalized_key TEXT NOT NULL,
  matched_id TEXT,
  matched_title TEXT,
  matched_status TEXT,
  reason TEXT NOT NULL,
  payload_json TEXT,
  status TEXT NOT NULL DEFAULT 'held',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingest_near_duplicates_status
  ON ingest_near_duplicates (status, created_at);
