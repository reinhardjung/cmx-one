-- Web-Firewall stellt sich stufenweise selbst schärfer (31.12.2026, Reiny, Regel 184): beobachten, dann eindeutige, wahrscheinliche und
-- zuletzt alle verdächtigen Anfragen abweisen; werden echte Besucher abgewiesen, geht sie von selbst zurück
DO $$ DECLARE c text; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'instance_security_policy'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%waf_mode%'
  LOOP EXECUTE format('ALTER TABLE instance_security_policy DROP CONSTRAINT %I', c); END LOOP;
END $$;
ALTER TABLE instance_security_policy
  ALTER COLUMN waf_mode SET DEFAULT 'auto',
  ADD CONSTRAINT instance_security_policy_waf_mode_check CHECK (waf_mode IN ('off','auto','detection','blocking')),
  -- 0 beobachten, 1 eindeutige, 2 wahrscheinliche, 3 alle verdächtigen Anfragen abweisen
  ADD COLUMN waf_stage smallint NOT NULL DEFAULT 0 CHECK (waf_stage BETWEEN 0 AND 3),
  ADD COLUMN waf_stage_at timestamptz NOT NULL DEFAULT now(),
  -- die gespeicherte Fassung stammt von CMX One selbst (Stufe), nicht von einer Person
  ADD COLUMN self_set boolean NOT NULL DEFAULT false;
-- „Erkennungsmodus“ war bisher die Vorgabe
UPDATE instance_security_policy SET waf_mode = 'auto' WHERE waf_mode = 'detection';
-- wie verdächtig die Anfrage war (Punkte des OWASP-Regelwerks, 5 je klarem Treffer)
ALTER TABLE waf_hit ADD COLUMN score int NOT NULL DEFAULT 5;
