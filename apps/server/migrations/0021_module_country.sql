-- Altversion: Länderauswahl je Fachbereich (Kontakte, Artikel, Belege); Währungen folgen dem ISO-Verzeichnis.
-- Entfernen ändert nur die Auswahl – Adressen, Artikel und Belege behalten ihre Codes.
CREATE TABLE module_country (
  module     text NOT NULL CHECK (module IN ('contacts','articles','receipts')),
  code       char(2) NOT NULL CHECK (code ~ '^[A-Z]{2}$'),
  sort_order int NOT NULL DEFAULT 0,
  PRIMARY KEY (module, code)
);
INSERT INTO module_country (module, code, sort_order)
SELECT m.module, c.code, c.ord
  FROM (VALUES ('CH',0),('LI',1),('DE',2),('AT',3),('EE',4),('FR',5),('IT',6),('US',7),('GB',8)) AS c(code, ord)
 CROSS JOIN (VALUES ('contacts'),('articles'),('receipts')) AS m(module);
