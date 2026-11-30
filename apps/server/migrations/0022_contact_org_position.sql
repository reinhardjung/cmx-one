-- Altversion: Ansprechpartner als verknüpfte Personenkontakte einer Organisation mit Reihenfolge (erste Person = Hauptkontakt)
ALTER TABLE contact ADD COLUMN org_position int CHECK (org_position >= 0);
CREATE INDEX contact_org_people_idx ON contact (organization_id, org_position) WHERE deleted_at IS NULL;
