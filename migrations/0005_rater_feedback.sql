-- Phone rater feedback (Good / Bad event / Bad prompt + notes).
CREATE TABLE IF NOT EXISTS rater_feedback (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  title TEXT NOT NULL,
  prompt TEXT,
  choice TEXT NOT NULL,
  note TEXT,
  era TEXT,
  theme TEXT,
  why TEXT,
  rated_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_rater_feedback_choice ON rater_feedback (choice);
CREATE INDEX IF NOT EXISTS idx_rater_feedback_updated ON rater_feedback (updated_at);
