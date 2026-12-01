-- Altversion „Tresor mit Ende-zu-Ende-Verschlüsselung im Browser“ (Entscheid 01.12.2026):
-- Der Server speichert nur Salt, Rundenzahl und den mit der Passphrase verpackten Datenschlüssel.
-- Geht die Passphrase verloren, sind E2E-Inhalte nicht wiederherstellbar (auch nicht durch die Administration).
CREATE TABLE vault_e2e_key (
  user_id uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  salt text NOT NULL CHECK (salt ~ '^[A-Za-z0-9_-]{16,64}$'),
  iterations int NOT NULL CHECK (iterations BETWEEN 100000 AND 10000000),
  wrapped_key text NOT NULL CHECK (wrapped_key ~ '^[A-Za-z0-9_-]{40,200}$'),
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE vault_item ADD COLUMN e2e boolean NOT NULL DEFAULT false;
