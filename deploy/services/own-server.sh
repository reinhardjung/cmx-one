#!/usr/bin/env bash
# Eigener Server (17.12.2026): Angaben des Hosts in den Server-Eintrag dieser Installation übernehmen, wenn leer:
# öffentliche IP, Betriebssystem (Nachschlagetabelle server.os, fehlt der Wert, wird er angelegt), die SSH-Schlüssel des
# Installationsbenutzers (nur öffentliche Teile, unter „SSH-Keys“ und dem Server zugeordnet) und „Zuständig“ = erster
# Administrator. Läuft aus services/setup.sh sowie bei cmx.sh up/update (als root, aus deploy/). Wiederholbar; von Hand
# Eingetragenes bleibt, Gelöschtes kommt nicht wieder (Tabelle auto_entry, Regel 143). Der eigene Server ist der Eintrag mit der Notiz „CMX-One-Server dieser Installation“ ohne Ersteller.
set -uo pipefail
cd "$(dirname "$0")/.."
[[ $EUID -eq 0 ]] || { echo "– Eigener Server: Angaben nur als root (sudo) – übersprungen"; exit 0; }
[[ -f .env ]] && . ./.env
psql_own() { ./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "$1" </dev/null; }
# Datenbank bereit und auf dem Stand dieser Version? (nach „up“ ohne --wait bis 60 s warten)
for _ in $(seq 1 30); do psql_own "SELECT 1 FROM auto_entry LIMIT 0" >/dev/null 2>&1 && break; sleep 2; done
OWN="(SELECT id FROM server WHERE notes = 'CMX-One-Server dieser Installation' AND created_by IS NULL AND deleted_at IS NULL ORDER BY created_at LIMIT 1)"

# öffentliche IP und Betriebssystem
PUB_IP="${CMX_PUBLIC_IP:-$(curl -4 -fsS --max-time 10 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')}"
[[ "$PUB_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || PUB_IP=""
os_label="$( . /etc/os-release 2>/dev/null; v="${NAME:-} ${VERSION_ID:-}"; [[ "${VERSION:-}" == *LTS* ]] && v="$v LTS"; printf '%s' "$v" | tr -cd 'A-Za-z0-9 ./()+_-' | sed 's/  */ /g; s/^ //; s/ $//')"
psql_own "
  INSERT INTO lookup_value (id, type, label, normalized, sort_order)
  SELECT gen_random_uuid(), 'server.os', '$os_label', lower('$os_label'), 10
  WHERE '$os_label' <> '' AND EXISTS (SELECT 1 FROM server WHERE id = $OWN AND os = '')
  ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
  UPDATE server SET os = COALESCE((SELECT label FROM lookup_value WHERE type = 'server.os' AND normalized = lower('$os_label') LIMIT 1), os),
    updated_at = now(), version = version + 1
  WHERE id = $OWN AND os = '' AND '$os_label' <> '';
  UPDATE server SET ip_address = NULLIF('$PUB_IP', '')::inet, updated_at = now(), version = version + 1
  WHERE id = $OWN AND ip_address IS NULL AND '$PUB_IP' <> ''" \
  && echo "✓ Eigener Server: öffentliche IP ${PUB_IP:-–} und Betriebssystem ${os_label:-–}"

# SSH-Schlüssel des Installationsbenutzers (authorized_keys ohne den CMX-Schlüssel); vorhandene nur zuordnen. Jeder
# Schlüssel genau einmal: in CMX gelöschte Schlüssel und entfernte Zuordnungen kommen beim nächsten Update nicht zurück
own_user="$(sed -n 1p /etc/cmx-bootstrap-user 2>/dev/null)"; own_user="${own_user:-${SUDO_USER:-}}"
# Update aus CMX One (systemd, ohne sudo): SSH-Benutzer aus dem Server-Eintrag
[[ -n "$own_user" ]] || own_user="$(./cmx.sh compose exec -T db psql -qtA -U cmx -d cmx -c "SELECT ssh_user FROM server WHERE id = $OWN" </dev/null 2>/dev/null | tr -cd 'a-z0-9._-')"
if [[ -n "$own_user" && "$own_user" != root ]] && id "$own_user" >/dev/null 2>&1; then
  own_ak="$(getent passwd "$own_user" | cut -d: -f6)/.ssh/authorized_keys"
  cmx_blob="$(cut -d' ' -f2 secrets/termix_ssh_key.pub 2>/dev/null)"
  key_sql=""
  while read -r k_type k_body k_comment; do
    [[ "$k_type" =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)$ ]] || continue
    [[ "$k_body" =~ ^[A-Za-z0-9+/]+={0,3}$ && "$k_body" != "$cmx_blob" ]] || continue
    k_fp="$(printf '%s %s\n' "$k_type" "$k_body" | ssh-keygen -lf /dev/stdin 2>/dev/null | awk '{print $2}')"
    [[ "$k_fp" =~ ^SHA256:[A-Za-z0-9+/]+$ ]] || continue
    k_comment="$(printf '%s' "$k_comment" | tr -cd 'A-Za-z0-9 ._@+-' | cut -c1-80)"
    k_name="${k_comment:-Installation ($own_user)}"
    k_pub="$k_type $k_body${k_comment:+ $k_comment}"
    key_sql+="WITH neu AS (
        INSERT INTO auto_entry (key) SELECT 'ssh-key:$k_fp' WHERE EXISTS (SELECT 1 FROM server WHERE id = $OWN)
        ON CONFLICT DO NOTHING RETURNING key),
      angelegt AS (
        INSERT INTO ssh_public_key (id, name, key_type, fingerprint, public_key)
        SELECT gen_random_uuid(), '$k_name', '$k_type', '$k_fp', '$k_pub' FROM neu
        ON CONFLICT (fingerprint) DO NOTHING RETURNING id),
      schluessel AS (
        SELECT id FROM angelegt UNION
        SELECT k.id FROM ssh_public_key k, neu WHERE k.fingerprint = '$k_fp' AND k.deleted_at IS NULL)
      INSERT INTO server_ssh_key (server_id, key_id) SELECT $OWN, id FROM schluessel
      ON CONFLICT DO NOTHING;"
  done < <(grep -v '^[[:space:]]*#' "$own_ak" 2>/dev/null | grep -E '^(ssh-|ecdsa-|sk-)' || true)
  if [[ -n "$key_sql" ]]; then
    psql_own "$key_sql" && echo "✓ Eigener Server: SSH-Schlüssel der Installation unter SSH-Keys abgeglichen"
  else
    echo "– Eigener Server: keine SSH-Schlüssel in $own_ak gefunden"
  fi
fi

# Zuständig für die Einträge der Installation: der erste Administrator, sobald es ihn gibt (sonst beim ersten Login)
psql_own "
  WITH a AS (SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1)
  UPDATE server SET responsible_user_id = (SELECT id FROM a), updated_at = now(), version = version + 1
  WHERE responsible_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM a);
  WITH a AS (SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1)
  UPDATE ssh_public_key SET owner_user_id = (SELECT id FROM a), updated_at = now(), version = version + 1
  WHERE owner_user_id IS NULL AND created_by IS NULL AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM a)" || true
exit 0
