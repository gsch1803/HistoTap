-- Official prompt queue review progress, approved event bank, and D1 schedule forecast.
-- Does not touch dual_reveal_review or data/schedule.json.

CREATE TABLE IF NOT EXISTS prompt_queue_review (
  batch_id TEXT PRIMARY KEY,
  current_index INTEGER NOT NULL DEFAULT 0,
  decisions_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prompt_queue_review_updated
  ON prompt_queue_review (updated_at);

CREATE TABLE IF NOT EXISTS event_bank (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  era TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT,
  anecdote_pick TEXT NOT NULL,
  anecdote_text TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  feedback TEXT,
  theme TEXT,
  date_label TEXT,
  payload_json TEXT,
  approved_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_event_bank_era ON event_bank (era);
CREATE INDEX IF NOT EXISTS idx_event_bank_updated ON event_bank (updated_at);

CREATE TABLE IF NOT EXISTS schedule_forecast (
  puzzle_number INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  event_ids_json TEXT NOT NULL,
  eras_json TEXT NOT NULL DEFAULT '[]',
  titles_json TEXT NOT NULL DEFAULT '[]',
  difficulties_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_schedule_forecast_updated
  ON schedule_forecast (updated_at);

CREATE TABLE IF NOT EXISTS schedule_forecast_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  start_puzzle INTEGER NOT NULL DEFAULT 0,
  forecast_days INTEGER NOT NULL DEFAULT 14,
  shortage_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
