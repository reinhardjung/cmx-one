-- =====================================================================================
-- 0004_oidc – Pocket ID / OIDC (Phase 5)
-- =====================================================================================
-- Kurzlebiger Login-Zustand (state/nonce/PKCE), einmalig verwendbar; state nur als Hash
CREATE TABLE oidc_login_state (
  state_hash    bytea PRIMARY KEY,
  code_verifier text NOT NULL,
  nonce         text NOT NULL,
  return_to     text NOT NULL DEFAULT '/',
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);
CREATE INDEX oidc_login_state_expiry_idx ON oidc_login_state (expires_at);

-- ID-Token nur verschlüsselt (Instanzschlüssel) für die zentrale Abmeldung (id_token_hint)
ALTER TABLE user_session ADD COLUMN id_token_enc bytea;
ALTER TABLE user_session ADD COLUMN oidc_sid text;
CREATE INDEX user_session_oidc_sid_idx ON user_session (oidc_sid) WHERE oidc_sid IS NOT NULL;

ALTER TABLE app_user ADD COLUMN last_login_at timestamptz;
