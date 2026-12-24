-- Mitgelieferte Vorlagen der Displays (Regel 130, Reiny 24.12.2026) stehen als gewöhnliche Vorlagen in der Liste. Angelegt
-- werden sie beim Start des Servers aus packages/contracts/src/display-ready.ts; hier steht, welche schon einmal da waren,
-- damit gelöschte nicht wiederkommen.
CREATE TABLE display_template_ready (
  key        text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
