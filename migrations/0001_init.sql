-- Per-round guesses from daily (and random) play.
CREATE TABLE IF NOT EXISTS guesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  puzzle_number INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  guess_years_ago REAL NOT NULL,
  answer_years_ago REAL,
  base_score INTEGER,
  multiplier REAL,
  score INTEGER NOT NULL,
  score_version INTEGER,
  difficulty TEXT,
  mode TEXT NOT NULL DEFAULT 'daily',
  created_at TEXT NOT NULL,
  UNIQUE (player_id, puzzle_number, item_id)
);

CREATE INDEX IF NOT EXISTS idx_guesses_puzzle ON guesses (puzzle_number);
CREATE INDEX IF NOT EXISTS idx_guesses_item ON guesses (item_id);
CREATE INDEX IF NOT EXISTS idx_guesses_created ON guesses (created_at);
CREATE INDEX IF NOT EXISTS idx_guesses_mode_puzzle ON guesses (mode, puzzle_number);
