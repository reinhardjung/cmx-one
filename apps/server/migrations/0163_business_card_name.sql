-- Visitenkarte unter /user/<Anzeigename> (27.12.2026, Reiny, Regel 116). Jeder je gezeigte Name bleibt der Person
-- zugeordnet: Nach einer Umbenennung führen alte Links und gedruckte QR-Codes weiterhin zu ihrer Karte und nie zu einer
-- anderen Person gleichen Namens (diese erhält name-2).
CREATE TABLE business_card_name (
  name       text PRIMARY KEY CHECK (name ~ '^[a-z0-9]([a-z0-9-]{0,58}[a-z0-9])?$'),
  user_id    uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX business_card_name_user ON business_card_name (user_id);
