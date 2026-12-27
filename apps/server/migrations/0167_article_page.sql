-- Kundenseite und QR-Aufkleber für Artikel und Geräte (27.12.2026, Reiny, Regel 148)
ALTER TABLE article ADD COLUMN page_enabled boolean NOT NULL DEFAULT false;

-- Links am Artikel; für Kunden sichtbar nur mit Häkchen
CREATE TABLE article_link (
  id         uuid PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES article(id) ON DELETE CASCADE,
  position   integer NOT NULL DEFAULT 0,
  title      text NOT NULL DEFAULT '',
  url        text NOT NULL CHECK (url ~* '^https?://'),
  public     boolean NOT NULL DEFAULT false
);
CREATE INDEX article_link_article_idx ON article_link (article_id);

-- Dateien des Artikels, die Kunden sehen; gezeigt wird nur, was zugleich noch am Artikel hängt (file_link)
CREATE TABLE article_public_file (
  article_id uuid NOT NULL REFERENCES article(id) ON DELETE CASCADE,
  file_id    uuid NOT NULL REFERENCES file(id) ON DELETE CASCADE,
  PRIMARY KEY (article_id, file_id)
);

-- Adresse /artikel/<Code>: Jeder je gedruckte Code bleibt beim Artikel, auch wenn dessen Nummer ändert, und geht nie an
-- einen anderen (auch nicht nach dem endgültigen Löschen). base = Code ohne Zähler, für Artikel mit gleicher Nummer.
CREATE TABLE article_code (
  code       text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9]([A-Za-z0-9._-]{0,78}[A-Za-z0-9])?$'),
  base       text NOT NULL,
  article_id uuid REFERENCES article(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX article_code_lower ON article_code (lower(code));
CREATE INDEX article_code_article_idx ON article_code (article_id);

-- Gerät: Artikel, dessen Kundenseite gilt, und zufälliger Teil der Adresse /geraet/<Inventarnummer>-<page_key>
ALTER TABLE inventory_item ADD COLUMN article_id uuid REFERENCES article(id) ON DELETE SET NULL;
ALTER TABLE inventory_item ADD COLUMN page_key text NOT NULL DEFAULT left(replace(gen_random_uuid()::text, '-', ''), 12) CHECK (page_key ~ '^[0-9a-f]{12}$');
CREATE INDEX inventory_item_article_idx ON inventory_item (article_id);
