-- Full prompt-queue process: unfiltered card pool, rework list, generation requests.
-- Additive only (CREATE IF NOT EXISTS / ADD COLUMN). Does not rebuild existing tables.

CREATE TABLE IF NOT EXISTS prompt_queue_cards (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  era TEXT NOT NULL,
  title TEXT NOT NULL,
  date_label TEXT,
  theme TEXT,
  prompt TEXT,
  modern_significance TEXT,
  traditional_anecdote TEXT,
  status TEXT NOT NULL DEFAULT 'unreviewed',
  feedback TEXT,
  rework_feedback TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prompt_queue_cards_status
  ON prompt_queue_cards (status);

CREATE INDEX IF NOT EXISTS idx_prompt_queue_cards_era_status
  ON prompt_queue_cards (era, status);

CREATE TABLE IF NOT EXISTS prompt_queue_generate_requests (
  id TEXT PRIMARY KEY,
  batch_id TEXT,
  status TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  completed_at TEXT,
  count INTEGER NOT NULL DEFAULT 20,
  target_mix_json TEXT NOT NULL DEFAULT '{}',
  rework_ids_json TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prompt_queue_generate_status
  ON prompt_queue_generate_requests (status, requested_at);

-- Additive column for need-based current card pointer (safe if already present via Worker self-heal).
-- SQLite / D1: ADD COLUMN fails if the column exists; Wrangler migration runners may skip
-- failed statements — Worker ensurePromptQueueProcessSchema also applies this ALTER.
