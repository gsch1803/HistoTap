-- Anecdote A/B: which variant was shown (ties to anecdote_dwell_ms / wikipedia_clicked).
ALTER TABLE guesses ADD COLUMN anecdote_variant_id TEXT;
ALTER TABLE guesses ADD COLUMN anecdote_experiment TEXT;
