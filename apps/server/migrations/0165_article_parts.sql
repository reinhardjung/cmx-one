-- Stücklisten (Regel 147, Reiny 27.12.2026): Ein Artikel besteht aus anderen Artikeln mit Menge.
ALTER TABLE article ADD COLUMN parts_price text NOT NULL DEFAULT 'calculated' CHECK (parts_price IN ('calculated', 'fixed'));

CREATE TABLE article_part (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id      uuid NOT NULL REFERENCES article(id) ON DELETE CASCADE,
  position        integer NOT NULL DEFAULT 0,
  part_article_id uuid NOT NULL REFERENCES article(id),
  -- leer = Standardvariante des Teils
  part_variant_id uuid REFERENCES article_variant(id) ON DELETE SET NULL,
  quantity        numeric(14,3) NOT NULL CHECK (quantity > 0),
  CHECK (part_article_id <> article_id)
);
CREATE INDEX article_part_article_idx ON article_part (article_id, position);
CREATE INDEX article_part_part_idx ON article_part (part_article_id);
CREATE INDEX article_part_variant_idx ON article_part (part_variant_id);

-- Beleg: Kopie der Teile zum Zeitpunkt der Übernahme, spätere Änderungen am Artikel wirken nicht
ALTER TABLE receipt_position ADD COLUMN show_parts boolean NOT NULL DEFAULT false;
ALTER TABLE receipt_position ADD COLUMN parts_calculated boolean NOT NULL DEFAULT false;

CREATE TABLE receipt_position_part (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_position_id uuid NOT NULL REFERENCES receipt_position(id) ON DELETE CASCADE,
  position            integer NOT NULL DEFAULT 0,
  article_id          uuid REFERENCES article(id) ON DELETE SET NULL,
  variant_id          uuid REFERENCES article_variant(id) ON DELETE SET NULL,
  title               text NOT NULL DEFAULT '',
  number              text NOT NULL DEFAULT '',
  quantity            numeric(14,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  base_quantity       numeric(14,3),
  unit_id             uuid REFERENCES lookup_value(id),
  part_group          text NOT NULL DEFAULT 'material' CHECK (part_group IN ('material', 'work', 'service')),
  cost                numeric(14,2),
  sales_price         numeric(14,2)
);
CREATE INDEX receipt_position_part_position_idx ON receipt_position_part (receipt_position_id, position);
CREATE INDEX receipt_position_part_article_idx ON receipt_position_part (article_id);
CREATE INDEX receipt_position_part_variant_idx ON receipt_position_part (variant_id);
