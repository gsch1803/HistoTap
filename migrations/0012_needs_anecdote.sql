-- Flag bank rows that need anecdote/reveal text before day assembly.
-- Additive only. Worker self-heal also adds this column.

-- Applied via ALTER when event_bank already exists:
--   ALTER TABLE event_bank ADD COLUMN needs_anecdote INTEGER NOT NULL DEFAULT 0;

SELECT 1;
