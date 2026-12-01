-- 1.4/1.5 Karte und Adresssuche (Altversion Kontakte)

ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms','default_currency_articles','default_currency_receipts','weather','maps'));

-- Kartenpunkt einer Kontaktadresse (WGS84), nur aus einer Auswahl im Adressverzeichnis
ALTER TABLE address
  ADD COLUMN latitude double precision,
  ADD COLUMN longitude double precision,
  ADD CONSTRAINT address_point_check CHECK (
    (latitude IS NULL) = (longitude IS NULL)
    AND (latitude IS NULL OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
  );

-- Amtliches Gebäudeadressverzeichnis der Schweiz (swisstopo, frei verfügbar). Abgeleitete öffentliche Geodaten,
-- keine Kontaktdaten. Wird bei jedem Import vollständig ersetzt (in einer Transaktion: Suche sieht bis zum Abschluss den alten Stand).
CREATE TABLE geo_address (
  id bigint PRIMARY KEY,                 -- EGAID
  street text NOT NULL,
  house_number text NOT NULL,
  postal_code text NOT NULL,
  city text NOT NULL,
  canton text NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  search text NOT NULL                   -- gefaltet: ohne Akzente, klein, nur Buchstaben/Ziffern
);
CREATE INDEX geo_address_search ON geo_address USING gin (to_tsvector('simple', search));

CREATE TABLE geo_dataset (
  name text PRIMARY KEY CHECK (name = 'swisstopo'),
  importing boolean NOT NULL DEFAULT false,
  started_at timestamptz,
  progress integer NOT NULL DEFAULT 0,
  rows integer NOT NULL DEFAULT 0,
  imported_at timestamptz,
  source_modified timestamptz,
  sha256 text,
  error text,
  failed_at timestamptz
);
INSERT INTO geo_dataset (name) VALUES ('swisstopo');
