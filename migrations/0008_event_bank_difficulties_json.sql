-- Multi-difficulty support for the official prompt-queue event bank.
-- Keeps legacy `difficulty` TEXT populated with the primary (first) value.
-- Existing rows with only `difficulty` continue to work via normalizeDifficulties.

ALTER TABLE event_bank ADD COLUMN difficulties_json TEXT;
