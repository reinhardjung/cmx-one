-- Mail-Dashboard und Signale (15.12.2026): VIP-Absender je Benutzer (je eine Kachel) und Ton/Hinweisfenster je Ereignis.
CREATE TABLE user_vip_mail (
  user_id  uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  address  text NOT NULL CHECK (address = lower(btrim(address)) AND length(address) BETWEEN 3 AND 320),
  label    text NOT NULL DEFAULT '' CHECK (length(label) <= 80),
  position int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, address)
);
CREATE TABLE user_notify (
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  event   text NOT NULL CHECK (event IN ('mail.normal', 'mail.vip', 'ticket.user', 'ticket.system')),
  sound   text NOT NULL CHECK (sound IN ('off', 'low', 'medium', 'high')),
  popup   boolean NOT NULL,
  PRIMARY KEY (user_id, event)
);
