-- Multi-difficulty support for the official prompt-queue event bank.
--
-- The Worker `ensurePromptQueueSchema` self-heal path may already have run
-- `ALTER TABLE event_bank ADD COLUMN difficulties_json TEXT` on live D1.
-- A second ADD COLUMN would fail and block later migrations, so this file is
-- intentionally a no-op. The column is still created for fresh DBs via the
-- CREATE TABLE in that same Worker bootstrap (and the ALTER self-heal).
--
-- Legacy `difficulty` TEXT stays populated with the primary (first) value;
-- existing single-difficulty rows normalize to a 1-element list in code.

SELECT 1;
