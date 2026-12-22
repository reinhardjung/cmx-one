-- Mehrere Artikel je Vertrag (Reiny 22.12.2026): Artikel, Menge, Preis pro Monat und MWST stehen neu je Position.
-- Jeder bestehende Vertrag bekommt genau eine Position mit unveränderten Werten; ihr Text ist die Bezeichnung des
-- Vertrags, damit die nächste Rechnung gleich aussieht. Die ID der Position ist die des Vertrags – so erkennt auch
-- das Einspielen älterer Datensicherungen sie wieder (data-upgrade.ts).
CREATE TABLE agreement_position (
  id uuid PRIMARY KEY,
  agreement_id uuid NOT NULL REFERENCES agreement(id) ON DELETE CASCADE,
  position int NOT NULL DEFAULT 0,
  title text NOT NULL DEFAULT '',
  article_id uuid REFERENCES article(id),
  quantity numeric(12,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  monthly_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
  vat_percent numeric(5,2) CHECK (vat_percent IS NULL OR vat_percent BETWEEN 0 AND 100)
);
CREATE INDEX agreement_position_agreement_idx ON agreement_position (agreement_id, position);
CREATE INDEX agreement_position_article_idx ON agreement_position (article_id);

INSERT INTO agreement_position (id, agreement_id, position, title, article_id, quantity, monthly_price, vat_percent)
  SELECT id, id, 0, title, article_id, quantity, monthly_price, vat_percent FROM agreement;

ALTER TABLE agreement DROP COLUMN article_id, DROP COLUMN quantity, DROP COLUMN monthly_price, DROP COLUMN vat_percent;
