-- Silent reveal engagement: anecdote dwell + Wikipedia click, per guess row.
ALTER TABLE guesses ADD COLUMN anecdote_dwell_ms INTEGER;
ALTER TABLE guesses ADD COLUMN wikipedia_clicked INTEGER;
