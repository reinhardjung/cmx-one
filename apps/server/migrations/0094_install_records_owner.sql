-- 17.12.2026: Einträge der Installation (eigener Server, Instanzen, SSH-Schlüssel; created_by IS NULL) ohne Zuständigen
-- bekommen den ersten Administrator. Neue Installationen: beim ersten Login des Administrators (install-owner.ts).
WITH admin AS (SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1)
UPDATE server SET responsible_user_id = (SELECT id FROM admin), updated_at = now(), version = version + 1
WHERE responsible_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM admin);

WITH admin AS (SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1)
UPDATE instance SET responsible_user_id = (SELECT id FROM admin), updated_at = now(), version = version + 1
WHERE responsible_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM admin);

WITH admin AS (SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1)
UPDATE ssh_public_key SET owner_user_id = (SELECT id FROM admin), updated_at = now(), version = version + 1
WHERE owner_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM admin);
