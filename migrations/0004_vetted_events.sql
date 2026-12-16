-- Vetted event+prompt pairs from the phone rater (Good → awaiting anecdote).
CREATE TABLE IF NOT EXISTS vetted_events (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  era TEXT,
  year_label TEXT,
  year_range_label TEXT,
  theme TEXT,
  why TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting approved anecdote',
  vetted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_vetted_events_status ON vetted_events (status);
CREATE INDEX IF NOT EXISTS idx_vetted_events_updated ON vetted_events (updated_at);
