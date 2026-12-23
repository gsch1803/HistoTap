-- Dual-reveal phone review progress (votes, notes, picks, card index, text export).
CREATE TABLE IF NOT EXISTS dual_reveal_review (
  batch_id TEXT PRIMARY KEY,
  current_index INTEGER NOT NULL DEFAULT 0,
  votes_json TEXT NOT NULL DEFAULT '{}',
  notes_json TEXT NOT NULL DEFAULT '{}',
  picks_json TEXT NOT NULL DEFAULT '{}',
  progress_text TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dual_reveal_review_updated
  ON dual_reveal_review (updated_at);
