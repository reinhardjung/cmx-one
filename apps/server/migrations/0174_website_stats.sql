-- Besucherstatistik der Websites (Reiny 28.12.2026, Regel 153): Schalter je Website, am Anfang aus. Die Zahlen liegen in
-- Umami; hier steht nur, unter welcher Kennung die Website dort geführt wird. Beim Ausschalten bleibt die Kennung,
-- damit die bisherigen Zahlen beim erneuten Einschalten weiterlaufen.
CREATE TABLE website_stats (
  instance_id uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  umami_website_id uuid,
  enabled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT enabled OR umami_website_id IS NOT NULL)
);
