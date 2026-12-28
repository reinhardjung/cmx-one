-- Besucherstatistik der Websites (Reiny 28.12.2026, Regel 153): CMX One zählt jede Website, die es hostet, ohne Schalter.
-- Die Zahlen liegen in Umami; hier steht nur, unter welcher Kennung die Website dort geführt wird und ob das Zählskript
-- auf dem Hosting-Server hinterlegt ist.
CREATE TABLE website_stats (
  instance_id uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  umami_website_id uuid,
  installed boolean NOT NULL DEFAULT false,
  -- letzter Versuch bzw. letzte Prüfung und dessen Fehler
  checked_at timestamptz,
  error text,
  CHECK (NOT installed OR umami_website_id IS NOT NULL)
);
