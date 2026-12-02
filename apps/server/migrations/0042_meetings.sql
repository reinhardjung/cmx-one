-- 1.13 / G30 Videokonferenzen mit MiroTalk SFU: geplant → läuft → beendet, mehrere Kontakte je Konferenz,
-- Einladungen per E-Mail. Sichtbar nur für den Benutzer, der die Konferenz angelegt hat.

CREATE TABLE video_meeting (
  id               uuid PRIMARY KEY,
  version          int NOT NULL DEFAULT 1,
  owner_user_id    uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  title            text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  room             text NOT NULL UNIQUE CHECK (room ~ '^cmx-[a-f0-9]{32}$'),
  state            text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'running', 'ended')),
  planned_at       timestamptz,
  started_at       timestamptz,
  ended_at         timestamptz,
  duration_minutes int CHECK (duration_minutes IS NULL OR duration_minutes >= 1),
  note             text NOT NULL DEFAULT '' CHECK (length(note) <= 10000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'planned') = (started_at IS NULL)),
  CHECK ((state = 'ended') = (ended_at IS NOT NULL AND duration_minutes IS NOT NULL))
);
CREATE INDEX video_meeting_owner_idx ON video_meeting (owner_user_id, state, coalesce(started_at, planned_at, created_at) DESC);

CREATE TABLE video_meeting_contact (
  meeting_id uuid NOT NULL REFERENCES video_meeting(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  position   int NOT NULL DEFAULT 0,
  PRIMARY KEY (meeting_id, contact_id)
);
CREATE INDEX video_meeting_contact_idx ON video_meeting_contact (contact_id);

CREATE TABLE video_meeting_invite (
  id         uuid PRIMARY KEY,
  meeting_id uuid NOT NULL REFERENCES video_meeting(id) ON DELETE CASCADE,
  email      text NOT NULL CHECK (length(email) <= 254),
  name       text NOT NULL DEFAULT '',
  state      text NOT NULL CHECK (state IN ('sent', 'failed')),
  error      text,
  sent_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX video_meeting_invite_idx ON video_meeting_invite (meeting_id, sent_at);
