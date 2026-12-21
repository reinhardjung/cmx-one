-- Gruppe je Tool (Reiny 21.12.2026, Regel 97): Gruppen aus Pocket ID (Claim „groups“) bei jeder Anmeldung merken. Die
-- Fusszeile zeigt Nicht-Administratoren nur die Tools ihrer Gruppen (cmx_tool_*). Leer = keine Tool-Gruppe.
ALTER TABLE app_user ADD COLUMN oidc_groups text[] NOT NULL DEFAULT '{}';
