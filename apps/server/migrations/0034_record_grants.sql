-- Altversion CMX Projects: organisatorische Gruppen mit Mitgliedern und Freigaben je Eintrag
-- (lesen < kommentieren < bearbeiten < verwalten). Freigaben gelten entlang Projekt → Aufgabe/Ticket (höchste Stufe zählt).
-- Ohne Freigabe in der Kette bleibt ein Eintrag wie bisher für alle mit Modulrecht offen.
CREATE TABLE project_group_member (
  group_id uuid NOT NULL REFERENCES lookup_value(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX project_group_member_user_idx ON project_group_member (user_id);

CREATE TABLE record_grant (
  entity text NOT NULL CHECK (entity IN ('project', 'task', 'ticket')),
  record_id uuid NOT NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('user', 'group')),
  subject_id uuid NOT NULL,
  level text NOT NULL CHECK (level IN ('read', 'comment', 'edit', 'manage')),
  PRIMARY KEY (entity, record_id, subject_type, subject_id)
);
CREATE INDEX record_grant_subject_idx ON record_grant (subject_type, subject_id);

CREATE FUNCTION grant_rank(l text) RETURNS int IMMUTABLE LANGUAGE sql AS
$$ SELECT CASE l WHEN 'read' THEN 1 WHEN 'comment' THEN 2 WHEN 'edit' THEN 3 WHEN 'manage' THEN 4 ELSE 0 END $$;

/* Höchste Stufe des Benutzers aus den Freigaben eines Eintrags; NULL = Eintrag hat keine Freigaben */
CREATE FUNCTION own_grant_level(p_entity text, p_id uuid, p_uid uuid) RETURNS int STABLE LANGUAGE sql AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM record_grant g WHERE g.entity = p_entity AND g.record_id = p_id) THEN NULL
    ELSE coalesce((SELECT max(grant_rank(g.level)) FROM record_grant g
                    WHERE g.entity = p_entity AND g.record_id = p_id
                      AND ((g.subject_type = 'user' AND g.subject_id = p_uid)
                        OR (g.subject_type = 'group' AND EXISTS (SELECT 1 FROM project_group_member m WHERE m.group_id = g.subject_id AND m.user_id = p_uid)))), 0)
  END $$;

/* Zugriffsstufe 0–4 (Administration wird in der Anwendung vorab freigegeben) */
CREATE FUNCTION record_level(p_entity text, p_id uuid, p_uid uuid) RETURNS int STABLE LANGUAGE plpgsql AS $$
DECLARE
  resp uuid; pid uuid; own int; parent int; presp uuid;
BEGIN
  IF p_entity = 'project' THEN SELECT responsible_user_id, NULL INTO resp, pid FROM project WHERE id = p_id;
  ELSIF p_entity = 'task' THEN SELECT responsible_user_id, project_id INTO resp, pid FROM task WHERE id = p_id;
  ELSE SELECT responsible_user_id, project_id INTO resp, pid FROM ticket WHERE id = p_id;
  END IF;
  IF resp = p_uid THEN RETURN 4; END IF;
  own := own_grant_level(p_entity, p_id, p_uid);
  IF pid IS NOT NULL THEN
    SELECT responsible_user_id INTO presp FROM project WHERE id = pid;
    IF presp = p_uid THEN RETURN 4; END IF;
    parent := own_grant_level('project', pid, p_uid);
  END IF;
  IF own IS NULL AND parent IS NULL THEN RETURN 4; END IF;
  RETURN greatest(coalesce(own, 0), coalesce(parent, 0));
END $$;
