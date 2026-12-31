-- Heikle Aktionen verlangen den Passkey nochmals (31.12.2026, Reiny, Regel 182)
-- Zeitpunkt des Passkeys (auth_time von Pocket ID) und Bindung an den Browser, der bestätigt hat (nur der Hash)
ALTER TABLE user_session ADD COLUMN confirmed_at timestamptz;
ALTER TABLE user_session ADD COLUMN confirm_hash bytea;
ALTER TABLE user_session ADD CONSTRAINT user_session_confirm_check CHECK ((confirmed_at IS NULL) OR (confirm_hash IS NOT NULL));

-- Bestätigung statt Anmeldung: gehört zu genau einer Sitzung
ALTER TABLE oidc_login_state ADD COLUMN session_id uuid REFERENCES user_session (id) ON DELETE CASCADE;

-- Notzugang (deploy/cmx.sh passkey-notfall): bis dahin braucht die Administration keine Bestätigung
CREATE TABLE confirmation_override (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  until    timestamptz NOT NULL
);
INSERT INTO confirmation_override (until) VALUES ('-infinity');
