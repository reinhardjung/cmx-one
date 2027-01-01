-- Online-Shop: Dienstleistungen, Abos und Lieferung erst nach der Zahlung (1.1.2027, Reiny, Regel 191)

-- Was zu einer bezahlten Bestellung schon veranlasst wurde und wann geliefert wurde
ALTER TABLE shop_order
  ADD COLUMN paid_at timestamptz,
  ADD COLUMN paid_error text,
  ADD COLUMN delivered_at timestamptz,
  ADD COLUMN delivered_by uuid REFERENCES app_user(id) ON DELETE SET NULL;
CREATE INDEX shop_order_unpaid_idx ON shop_order (created_at) WHERE paid_at IS NULL;

-- Bestellte Artikel, so wie sie bestellt wurden (die Rechnung lässt sich später ändern)
CREATE TABLE shop_order_item (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES shop_order(id) ON DELETE CASCADE,
  position int NOT NULL DEFAULT 0,
  article_id uuid REFERENCES article(id) ON DELETE SET NULL,
  -- bestellte Variante: bestimmt, wer den Termin anbietet
  variant_id uuid REFERENCES article_variant(id) ON DELETE SET NULL,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('product','service')),
  quantity int NOT NULL CHECK (quantity > 0),
  unit_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  -- Abo: Zahlung je Monat oder Jahr und die Periode, die schon auf der Rechnung der Bestellung steht
  billing_interval text CHECK (billing_interval IN ('month','year')),
  period_from date,
  period_to date,
  agreement_id uuid REFERENCES agreement(id) ON DELETE SET NULL,
  -- gewählte Person bei Dienstleistungen mit Termin; leer = „Egal wer“. Der Name steht auch in title
  person_id uuid REFERENCES app_user(id) ON DELETE SET NULL,
  person_name text NOT NULL DEFAULT '',
  -- Terminwahl (Regel 190), sobald bezahlt ist
  booking_url text,
  booking_embed_url text,
  CHECK ((billing_interval IS NULL) = (period_from IS NULL) AND (period_from IS NULL) = (period_to IS NULL))
);
CREATE INDEX shop_order_item_order_idx ON shop_order_item (order_id, position);
CREATE INDEX shop_order_item_article_idx ON shop_order_item (article_id);
CREATE INDEX shop_order_item_variant_idx ON shop_order_item (variant_id);
CREATE INDEX shop_order_item_agreement_idx ON shop_order_item (agreement_id);
CREATE INDEX shop_order_item_person_idx ON shop_order_item (person_id);

-- Bestellungen von früher: schon bezahlte lösen nichts mehr aus
UPDATE shop_order o SET paid_at = now() FROM receipt r WHERE r.id = o.receipt_id AND r.payment_status = 'paid';
INSERT INTO shop_order_item (id, order_id, position, article_id, variant_id, title, kind, quantity, unit_price)
  SELECT gen_random_uuid(), o.id, p.position, p.article_id, p.variant_id, coalesce(p.title, a.title), a.kind, greatest(1, round(coalesce(p.quantity, 1)))::int, greatest(0, coalesce(p.unit_price, 0))
    FROM shop_order o JOIN receipt_position p ON p.receipt_id = o.receipt_id JOIN article a ON a.id = p.article_id;
