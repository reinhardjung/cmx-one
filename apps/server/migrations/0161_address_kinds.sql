-- Die Art der Adresse bestimmt allein, wofür sie gilt (Reiny 27.12.2026, Regel 141).
-- Rechnungsadresse = Art „Rechnung“, sonst „Geschäftlich“, sonst die erste. Hauptadresse = „Geschäftlich“, sonst die
-- erste. Bei mehreren Adressen derselben Art gilt die oberste. Die Häkchen „Standard“ und „Rechnungsadresse“ entfallen.
--
-- Übernahme: Jeder Kontakt behält seine bisherige Rechnungsadresse (Häkchen, sonst Standard, sonst die erste).
-- Einzige gewollte Ausnahme: Ohne Häkchen gilt neu eine Adresse der Art „Rechnung“ vor der Standardadresse.
-- Wo die Reihenfolge genügt, wird nur sortiert; sonst erhält die Adresse die Art „Rechnung“, die bisherige Art steht
-- dann in der Bezeichnung bzw. im Häkchen „Auch Lieferadresse“. Die Hauptadresse bleibt, soweit die Regel es zulässt.
--
-- «Auch Lieferadresse» (Reiny 27.12.2026): Häkchen an einer Adresse anderer Art, solange es keine der Art „Lieferung“ gibt.
-- Wird eine Lieferadresse bei der Übernahme zur Rechnungsadresse, erhält sie dieses Häkchen.
ALTER TABLE address ADD COLUMN is_delivery boolean NOT NULL DEFAULT false;

-- Als Funktion über die Zeilen, weil auch ältere Datensicherungen (System → Daten) so übernommen werden.
-- Liefert nur Adressen, die sich ändern.
CREATE FUNCTION address_kinds_from_flags(ids uuid[], contacts uuid[], positions int[], kinds text[], labels text[], defaults boolean[], billings boolean[])
RETURNS TABLE (id uuid, contact_id uuid, "position" int, kind text, label text, is_delivery boolean)
LANGUAGE sql STABLE AS $$
  WITH a AS (
    SELECT r.id, r.contact_id, r.position AS pos, r.kind, COALESCE(r.label, '') AS label,
           COALESCE(r.is_default, false) AS is_default, COALESCE(r.is_billing, false) AS is_billing,
           row_number() OVER (PARTITION BY r.contact_id ORDER BY r.position, r.id) AS ord
      FROM unnest(ids, contacts, positions, kinds, labels, defaults, billings) AS r(id, contact_id, "position", kind, label, is_default, is_billing)
  ), old AS (
    -- bill = bisherige Rechnungsadresse, main = bisherige Hauptadresse
    SELECT a.*,
           first_value(a.id) OVER (PARTITION BY a.contact_id ORDER BY a.is_billing DESC, (a.kind = 'billing') DESC, a.is_default DESC, a.ord) AS bill,
           first_value(a.id) OVER (PARTITION BY a.contact_id ORDER BY a.is_default DESC, a.ord) AS main,
           first_value(a.kind) OVER (PARTITION BY a.contact_id ORDER BY a.is_default DESC, a.ord) AS main_kind,
           bool_or(a.kind = 'billing') OVER (PARTITION BY a.contact_id) AS has_billing,
           bool_or(a.kind = 'business') OVER (PARTITION BY a.contact_id) AS has_business,
           count(*) FILTER (WHERE a.kind = 'delivery') OVER (PARTITION BY a.contact_id) = 1 AS one_delivery
      FROM a
  ), kinds AS (
    SELECT old.*,
           CASE WHEN old.id = old.bill AND old.kind <> 'billing' AND (
                       old.has_billing
                       OR (old.has_business AND old.kind <> 'business')
                       OR (old.bill <> old.main AND (old.main_kind = 'business' OR NOT old.has_business)))
                THEN 'billing' ELSE old.kind END AS new_kind
      FROM old
  ), picks AS (
    -- was die neue Regel bei unveränderter Reihenfolge wählt
    SELECT k.*,
           first_value(k.id) OVER (PARTITION BY k.contact_id ORDER BY (k.new_kind = 'billing') DESC, (k.new_kind = 'business') DESC, k.ord) AS new_bill,
           first_value(k.id) OVER (PARTITION BY k.contact_id ORDER BY (k.new_kind = 'business') DESC, k.ord) AS new_main,
           bool_or(k.id = k.bill AND k.new_kind = 'billing') OVER (PARTITION BY k.contact_id) AS bill_is_billing,
           -- lässt sich die Hauptadresse durch Sortieren erhalten?
           bool_or(k.id = k.main AND NOT (k.new_kind = 'billing' AND k.main <> k.bill)
                   AND (k.new_kind = 'business' OR NOT k.still_business)) OVER (PARTITION BY k.contact_id) AS main_possible
      FROM (SELECT kinds.*, bool_or(kinds.new_kind = 'business') OVER (PARTITION BY kinds.contact_id) AS still_business FROM kinds) k
  ), sorted AS (
    SELECT p.*,
           CASE WHEN p.new_bill = p.bill AND (p.new_main = p.main OR NOT p.main_possible) THEN p.ord
                ELSE row_number() OVER (PARTITION BY p.contact_id ORDER BY
                       CASE WHEN p.id = p.main AND p.main_possible AND p.bill_is_billing THEN 0
                            WHEN p.id = p.bill THEN 1
                            ELSE 2 END, p.ord)
           END AS new_ord
      FROM picks p
  )
  SELECT s.id, s.contact_id,
         CASE WHEN s.new_ord = s.ord THEN s.pos ELSE nth.pos END,
         s.new_kind,
         CASE WHEN s.new_kind = s.kind THEN s.label
              -- private Adressen bleiben erkennbar und damit von der digitalen Visitenkarte ausgeschlossen
              WHEN s.kind = 'private' AND s.label !~* '^\s*privat\y' THEN concat_ws(' – ', 'Privat', NULLIF(btrim(s.label), ''))
              WHEN btrim(s.label) <> '' THEN s.label
              WHEN s.kind = 'business' THEN 'Geschäftlich'
              WHEN s.kind = 'delivery' AND NOT s.one_delivery THEN 'Lieferung'
              ELSE '' END,
         s.new_kind <> s.kind AND s.kind = 'delivery' AND s.one_delivery
    FROM sorted s
    JOIN a nth ON nth.contact_id = s.contact_id AND nth.ord = s.new_ord
   WHERE s.new_kind <> s.kind OR s.new_ord <> s.ord
$$;

WITH changed AS (
  SELECT c.* FROM (
    SELECT array_agg(id ORDER BY id) AS ids, array_agg(contact_id ORDER BY id) AS contacts, array_agg(position ORDER BY id) AS positions,
           array_agg(kind ORDER BY id) AS kinds, array_agg(label ORDER BY id) AS labels,
           array_agg(is_default ORDER BY id) AS defaults, array_agg(is_billing ORDER BY id) AS billings
      FROM address
  ) x, address_kinds_from_flags(x.ids, x.contacts, x.positions, x.kinds, x.labels, x.defaults, x.billings) c
), upd AS (
  UPDATE address a SET kind = c.kind, position = c.position, label = c.label, is_delivery = c.is_delivery FROM changed c WHERE a.id = c.id
)
-- ein noch offener Editor darf die übernommenen Adressen nicht mit dem alten Stand überschreiben
UPDATE contact SET version = version + 1, updated_at = now() WHERE id IN (SELECT contact_id FROM changed);

-- löscht auch den Index address_one_billing
ALTER TABLE address DROP COLUMN is_billing, DROP COLUMN is_default;
