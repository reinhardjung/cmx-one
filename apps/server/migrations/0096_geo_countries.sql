-- Adresssuche und Karte für weitere Länder (17.12.2026): Je gewähltem Land ein Verzeichnis aus OpenStreetMap
-- (Photon-Datenauszug). Die Adressen liegen je Land in einer eigenen Tabelle geo_address_<land> (gleicher Aufbau wie
-- geo_address, Spalte canton = Region), die beim Import vollständig ersetzt und beim Abwählen gelöscht wird.
ALTER TABLE geo_dataset DROP CONSTRAINT geo_dataset_name_check;
ALTER TABLE geo_dataset ADD CONSTRAINT geo_dataset_name_check CHECK (name = 'swisstopo' OR name ~ '^osm-[a-z]{2}$');
