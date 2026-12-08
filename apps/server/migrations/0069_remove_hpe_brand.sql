-- Entscheid 07.12.2026: Marke „Hewlett Packard Enterprise“ aus den Standardwerten entfernen (nur „Hewlett-Packard“ bleibt).
-- Unbenutzt → löschen; falls ein Artikel sie schon verwendet → nur ausblenden (Artikel behält die Angabe).
DELETE FROM lookup_value v
WHERE v.type = 'article.brand' AND v.normalized = 'hewlett packard enterprise'
  AND NOT EXISTS (SELECT 1 FROM article a WHERE a.brand_id = v.id);
UPDATE lookup_value SET active = false
WHERE type = 'article.brand' AND normalized = 'hewlett packard enterprise';
