-- G13: Standard-MWST-Satz am Artikel; wird in neue Belegpositionen übernommen und bleibt dort änderbar.
ALTER TABLE article ADD COLUMN vat_percent numeric(5,2) CHECK (vat_percent IS NULL OR (vat_percent >= 0 AND vat_percent <= 100));
