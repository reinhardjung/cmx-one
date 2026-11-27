-- G39: Standardbank (höchstens eine aktive, nicht gelöschte)
ALTER TABLE bank_account ADD COLUMN is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX bank_account_one_default ON bank_account ((true)) WHERE is_default AND deleted_at IS NULL;
ALTER TABLE bank_account ADD CONSTRAINT bank_account_default_active CHECK (NOT is_default OR active);
