-- Altversion „Zugeordneter Artikel“ je Tätigkeit (für spätere Verrechnung)
ALTER TABLE activity ADD COLUMN article_id uuid REFERENCES article(id);
