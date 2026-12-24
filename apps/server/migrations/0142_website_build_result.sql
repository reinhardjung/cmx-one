-- Build-Meldung mit Ergebnis, Branch und Protokollende (23.12.2026): fehlgeschlagene Builds sind sichtbar, der Branch
-- cmx-entwurf (Website mit Claude generieren) wird gebaut, aber nicht von selbst ausgeliefert.
ALTER TABLE website_build
  ADD COLUMN result text NOT NULL DEFAULT 'success' CHECK (result IN ('success','failure')),
  ADD COLUMN branch text NOT NULL DEFAULT '' CHECK (length(branch) <= 100),
  ADD COLUMN log    text NOT NULL DEFAULT '' CHECK (octet_length(log) <= 16384);

-- Kommt ein Build, während eine Auslieferung läuft, wartet er (bisher blieb er liegen): je Website höchstens eine
-- laufende und eine wartende Auslieferung
DROP INDEX website_deploy_one_active;
CREATE UNIQUE INDEX website_deploy_one_running ON website_deploy (instance_id) WHERE state = 'running';
CREATE UNIQUE INDEX website_deploy_one_queued ON website_deploy (instance_id) WHERE state = 'queued';
