-- Artikel mit Varianten und Stücklisten (27.12.2026, Reiny, Regel 147): Die Stückliste gehört zur Variante, Artikel haben
-- feste Nummern, Belege halten Nummer und Unterteile fest. Dieselben Schritte für ältere Datensicherungen: data-upgrade.ts.
-- Preise und Belege bleiben, wie sie sind; archivierte Artikel und der Papierkorb ziehen mit.

ALTER TABLE article ADD COLUMN structure text NOT NULL DEFAULT 'variants' CHECK (structure IN ('variants', 'parts'));
ALTER TABLE article_variant ADD COLUMN parts_price text NOT NULL DEFAULT 'calculated' CHECK (parts_price IN ('calculated', 'fixed'));

-- 1. Belege: die heute gedruckte Nummer festhalten, bevor sich Nummern ergänzen
ALTER TABLE receipt_position ADD COLUMN article_number text;
UPDATE receipt_position p SET article_number = coalesce(
    nullif((SELECT v.number FROM article_variant v WHERE v.article_id = p.article_id ORDER BY (v.id IS NOT DISTINCT FROM p.variant_id) DESC, v.is_default DESC, v.position, v.id LIMIT 1), ''),
    (SELECT a.number FROM article a WHERE a.id = p.article_id), '')
  WHERE p.kind = 'article' AND p.article_id IS NOT NULL;

ALTER TABLE receipt_position_part ADD COLUMN parent_id uuid REFERENCES receipt_position_part(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX receipt_position_part_parent_idx ON receipt_position_part (parent_id) WHERE parent_id IS NOT NULL;

-- 2. Jeder Artikel hat mindestens eine Variante und genau eine Standardvariante
INSERT INTO article_variant (id, article_id, position, is_default, number, status)
  SELECT gen_random_uuid(), a.id, 0, true, a.number, CASE WHEN a.active THEN 'available' ELSE 'discontinued' END
    FROM article a WHERE NOT EXISTS (SELECT 1 FROM article_variant v WHERE v.article_id = a.id);
UPDATE article_variant SET is_default = true WHERE id IN (
  SELECT DISTINCT ON (v.article_id) v.id FROM article_variant v
   WHERE NOT EXISTS (SELECT 1 FROM article_variant d WHERE d.article_id = v.article_id AND d.is_default) ORDER BY v.article_id, v.position, v.id);

-- 3. Stückliste vom Artikel zur Variante; bei mehreren Varianten erhält jede eine Kopie
UPDATE article a SET structure = 'parts'
  WHERE EXISTS (SELECT 1 FROM article_part p WHERE p.article_id = a.id) AND (SELECT count(*) FROM article_variant v WHERE v.article_id = a.id) = 1;
UPDATE article_variant v SET parts_price = a.parts_price FROM article a WHERE a.id = v.article_id;
ALTER TABLE article_part ADD COLUMN variant_id uuid REFERENCES article_variant(id) ON DELETE CASCADE;
UPDATE article_part p SET part_variant_id = (SELECT v.id FROM article_variant v WHERE v.article_id = p.part_article_id AND v.is_default)
  WHERE NOT EXISTS (SELECT 1 FROM article_variant v WHERE v.id = p.part_variant_id AND v.article_id = p.part_article_id);
INSERT INTO article_part (article_id, variant_id, position, part_article_id, part_variant_id, quantity)
  SELECT p.article_id, v.id, p.position, p.part_article_id, p.part_variant_id, p.quantity FROM article_part p JOIN article_variant v ON v.article_id = p.article_id AND NOT v.is_default;
UPDATE article_part p SET variant_id = v.id FROM article_variant v WHERE p.variant_id IS NULL AND v.article_id = p.article_id AND v.is_default;

ALTER TABLE article_part ALTER COLUMN variant_id SET NOT NULL;
ALTER TABLE article_part ALTER COLUMN part_variant_id SET NOT NULL;
-- eine verwendete Variante darf nicht verschwinden
ALTER TABLE article_part DROP CONSTRAINT article_part_part_variant_id_fkey;
ALTER TABLE article_part ADD CONSTRAINT article_part_part_variant_id_fkey FOREIGN KEY (part_variant_id) REFERENCES article_variant(id);
ALTER TABLE article_part DROP COLUMN article_id; -- samt Index und Prüfung auf sich selbst (prüft neu der Server über alle Stufen)
CREATE INDEX article_part_owner_idx ON article_part (variant_id, position);
ALTER TABLE article DROP COLUMN parts_price;

-- 4. Verzeichnis: Jede je vergebene Nummer bleibt beim Artikel, auch nach dem endgültigen Löschen (darum ohne Fremdschlüssel).
-- owner_id = Artikel (Hauptnummer) oder Variante. Bestehende Doppelte sind möglich, deshalb prüft der Server beim Speichern.
CREATE TABLE article_number (
  number_key text NOT NULL,
  article_id uuid NOT NULL,
  owner_id   uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (number_key, owner_id)
);
CREATE INDEX article_number_article_idx ON article_number (article_id);

/** Heutige Nummern ins Verzeichnis aufnehmen (Migration, nach einem Import) */
CREATE FUNCTION register_article_numbers() RETURNS void LANGUAGE sql AS $$
  INSERT INTO article_number (number_key, article_id, owner_id)
    SELECT lower(btrim(number)), id, id FROM article WHERE btrim(number) <> ''
    UNION ALL
    SELECT lower(btrim(number)), article_id, id FROM article_variant WHERE btrim(number) <> ''
  ON CONFLICT DO NOTHING;
$$;
SELECT register_article_numbers();

-- 5. Fehlende Nummern: bei einer Variante gilt deren Nummer für beide, bei mehreren werden nur leere ergänzt
UPDATE article a SET number = v.number FROM article_variant v
  WHERE v.article_id = a.id AND btrim(v.number) <> '' AND a.number <> v.number AND (SELECT count(*) FROM article_variant x WHERE x.article_id = a.id) = 1;
DO $$
DECLARE
  a record;
  v record;
  main text;
  key text;
  n int := 10000;
  i int;
  total int;
BEGIN
  FOR a IN SELECT x.id, btrim(x.number) AS number FROM article x
            WHERE btrim(x.number) = '' OR EXISTS (SELECT 1 FROM article_variant y WHERE y.article_id = x.id AND btrim(y.number) = '')
            ORDER BY x.created_at, x.id LOOP
    main := a.number;
    IF main = '' THEN
      LOOP n := n + 1; EXIT WHEN NOT EXISTS (SELECT 1 FROM article_number WHERE number_key = n::text); END LOOP;
      main := n::text;
      UPDATE article SET number = main WHERE id = a.id;
      INSERT INTO article_number (number_key, article_id, owner_id) VALUES (main, a.id, a.id);
    END IF;
    SELECT count(*) INTO total FROM article_variant WHERE article_id = a.id;
    IF total = 1 THEN
      UPDATE article_variant SET number = main WHERE article_id = a.id;
      CONTINUE;
    END IF;
    SELECT coalesce(max(substr(number_key, length(main) + 2)::int), 0) INTO i FROM article_number
      WHERE article_id = a.id AND left(number_key, length(main) + 1) = lower(main) || '-' AND substr(number_key, length(main) + 2) ~ '^\d{2,9}$';
    FOR v IN SELECT id FROM article_variant WHERE article_id = a.id AND btrim(number) = '' ORDER BY position, id LOOP
      LOOP i := i + 1; key := main || '-' || lpad(i::text, greatest(2, length(i::text)), '0'); EXIT WHEN NOT EXISTS (SELECT 1 FROM article_number WHERE number_key = lower(key)); END LOOP;
      UPDATE article_variant SET number = key WHERE id = v.id;
      INSERT INTO article_number (number_key, article_id, owner_id) VALUES (lower(key), a.id, v.id);
    END LOOP;
  END LOOP;
END $$;
SELECT register_article_numbers();

-- 6. Doppelte Nummern bleiben, stehen aber im Protokoll (auch nach einem Import)
CREATE FUNCTION log_duplicate_article_numbers() RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  d record;
  n int := 0;
BEGIN
  FOR d IN
    SELECT min(u.number) AS number, array_agg(DISTINCT u.article_id) AS ids, string_agg(DISTINCT '«' || a.title || '»', ', ') AS titles
      FROM (SELECT btrim(number) AS number, id AS article_id, true AS main FROM article
            UNION ALL SELECT btrim(number), article_id, false FROM article_variant) u JOIN article a ON a.id = u.article_id
     WHERE u.number <> '' GROUP BY lower(u.number) HAVING count(DISTINCT u.article_id) > 1 OR count(*) FILTER (WHERE NOT u.main) > 1
     ORDER BY lower(min(u.number))
  LOOP
    n := n + 1;
    RAISE NOTICE 'Artikelnummer % ist mehrfach vergeben: %', d.number, d.titles;
    INSERT INTO audit_log (actor_name, entity, entity_id, action, summary)
      SELECT 'System', 'article', x::text, 'update', left('Artikelnummer «' || d.number || '» ist mehrfach vergeben: ' || d.titles, 1000) FROM unnest(d.ids) x;
  END LOOP;
  RETURN n;
END $$;
SELECT log_duplicate_article_numbers();
