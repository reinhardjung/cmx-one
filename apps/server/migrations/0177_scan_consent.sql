-- Einverständnis des Kunden vor einem Scan (28.12.2026, Reiny, Regeln 123 und 150): Der Kunde öffnet einen Link, unterschreibt mit
-- dem Finger und bestätigt. Gleicher Ablauf für NetScan und WebScan. Bewusst ohne IP-Adresse.
CREATE TABLE scan_consent (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('net', 'web')),
  contact_id uuid REFERENCES contact (id) ON DELETE SET NULL,
  -- NetScan: gilt für diesen Netzscan (mit «always» auch für weitere), solange der Kunde derselbe ist; unterschrieben wird auf dessen Link
  net_scan_request_id uuid REFERENCES net_scan_request (id) ON DELETE SET NULL,
  -- WebScan: gilt nur für diese Adressen und Domains; eigener Link
  name text NOT NULL DEFAULT '',
  target_server_id uuid REFERENCES server (id) ON DELETE SET NULL,
  targets text[] NOT NULL DEFAULT '{}',
  ips text[] NOT NULL DEFAULT '{}',
  domains text[] NOT NULL DEFAULT '{}',
  token uuid UNIQUE,
  token_expires_at timestamptz,
  -- Unterschrift: Wortlaut, Name, Zeit des Servers und Linien als SVG-Pfad
  content text NOT NULL DEFAULT '',
  signer text NOT NULL DEFAULT '',
  signed_at timestamptz,
  signature text NOT NULL DEFAULT '',
  -- Wahl des Kunden: nur dieser Scan oder auch künftige, bis er widerruft
  scope text CHECK (scope IN ('once', 'always')),
  revoked_at timestamptz,
  -- WebScan: E-Mail-Adresse, an die der Link ging; dorthin geht auch der Hinweis vor weiteren Scans
  sent_to text NOT NULL DEFAULT '',
  -- Nachweis als PDF
  file_id uuid REFERENCES file (id) ON DELETE SET NULL,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user (id) ON DELETE SET NULL
);
CREATE INDEX scan_consent_contact_idx ON scan_consent (contact_id);
CREATE INDEX scan_consent_request_idx ON scan_consent (net_scan_request_id) WHERE net_scan_request_id IS NOT NULL;

-- WebScan für Kunden: Kunde, Einverständnis, Bericht als Link (14 Tage, nie verlängert) und Rechnung wie beim Netzscan
ALTER TABLE web_scan
  ADD COLUMN contact_id uuid REFERENCES contact (id) ON DELETE SET NULL,
  ADD COLUMN consent_id uuid REFERENCES scan_consent (id) ON DELETE SET NULL,
  ADD COLUMN article_id uuid REFERENCES article (id) ON DELETE SET NULL,
  ADD COLUMN variant_id uuid REFERENCES article_variant (id) ON DELETE SET NULL,
  ADD COLUMN receipt_id uuid REFERENCES receipt (id) ON DELETE SET NULL,
  ADD COLUMN result_token uuid UNIQUE,
  ADD COLUMN result_expires_at timestamptz;
CREATE INDEX web_scan_contact_idx ON web_scan (contact_id) WHERE contact_id IS NOT NULL;

-- Verlauf je Scan: Versand, Aufrufe des Berichts, Rechnung. Bewusst ohne IP-Adresse.
CREATE TABLE web_scan_event (
  id uuid PRIMARY KEY,
  scan_id uuid NOT NULL REFERENCES web_scan (id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  text text NOT NULL
);
CREATE INDEX web_scan_event_scan_idx ON web_scan_event (scan_id, at DESC);
