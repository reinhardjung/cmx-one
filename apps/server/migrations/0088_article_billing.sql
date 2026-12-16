-- Artikel (Entscheid 16.12.2026): Abrechnung ersetzt die Typen in der Maske; Kategorien gehören zu einer Art.
ALTER TABLE article ADD COLUMN billing text NOT NULL DEFAULT 'once' CHECK (billing IN ('once','subscription','effort'));
ALTER TABLE article ADD COLUMN billing_unit text CHECK (billing_unit IN ('month','year','hour'));
ALTER TABLE article ADD CONSTRAINT article_billing_unit CHECK (
  (billing = 'once' AND billing_unit IS NULL)
  OR (billing = 'subscription' AND billing_unit IN ('month','year'))
  OR (billing = 'effort' AND billing_unit = 'hour'));

-- bisheriger Typ „Abonnement“/„Abo“ wird zu Abo je Monat
UPDATE article a SET billing = 'subscription', billing_unit = 'month'
WHERE EXISTS (SELECT 1 FROM article_type t JOIN lookup_value l ON l.id = t.lookup_id
              WHERE t.article_id = a.id AND l.normalized IN ('abonnement','abo'));

-- Artikelkategorien: Art product|service oder ohne Zuordnung (für beide)
ALTER TABLE lookup_value DROP CONSTRAINT lookup_status_category;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_status_category CHECK (
  (type = 'project.status' AND category IN ('planned','in_progress','done','on_hold'))
  OR (type = 'project.taskStatus' AND category IN ('open','in_progress','done'))
  OR (type = 'project.ticketStatus' AND category IN ('open','in_progress','waiting','closed'))
  OR (type = 'article.category' AND (category IS NULL OR category IN ('product','service')))
  OR (type NOT IN ('project.status','project.taskStatus','project.ticketStatus','article.category') AND category IS NULL));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'article.category', d.label, lower(d.label), d.ord
FROM (VALUES ('Hardware', 10), ('Software', 11), ('Büromaterial', 12),
             ('Beratung', 20), ('Programmierung', 21), ('Schulung', 22), ('Support', 23), ('Wartung', 24), ('Administration', 25)) AS d(label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
UPDATE lookup_value SET category = 'product' WHERE type = 'article.category' AND normalized IN ('hardware','software','büromaterial');
UPDATE lookup_value SET category = 'service' WHERE type = 'article.category' AND normalized IN ('beratung','programmierung','schulung','support','wartung','administration');
