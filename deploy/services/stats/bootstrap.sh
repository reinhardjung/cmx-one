#!/usr/bin/env bash
# Umami (Besucherstatistik) einrichten, wiederholbar: Vorgabe-Passwort des Administrators ersetzen, Benutzer „cmx“ (Rolle
# user, ohne Verwaltung) anlegen, dessen API-Schlüssel (für CMX One) und Sitzung (für die Oberfläche hinter der Schranke,
# site.caddy) ablegen. Läuft bei services/setup.sh, deploy/cmx.sh up und nach einem Update.
#   bootstrap.sh prepare   nur Zugänge der Datenbank anlegen (vor dem Start, auch von cmx.sh compose)
# Rückgabe: 0 = alles vorhanden, 10 = neuer Schlüssel für CMX One (App neu starten), sonst Fehler.
set -uo pipefail
umask 077
rnd() { openssl rand -hex "$1"; }
if [[ ! -s secrets/umami-db.env || ! -s secrets/umami.env ]]; then
  p="$(sed -n 's/^POSTGRES_PASSWORD=//p' secrets/umami-db.env 2>/dev/null)"; p="${p:-$(rnd 24)}"
  printf 'POSTGRES_DB=umami\nPOSTGRES_USER=umami\nPOSTGRES_PASSWORD=%s\n' "$p" > secrets/umami-db.env
  printf 'DATABASE_URL=postgresql://umami:%s@umami-db:5432/umami\nAPP_SECRET=%s\n' "$p" "$(rnd 32)" > secrets/umami.env
fi
for f in umami_api_key umami_ui_token; do [[ -e secrets/$f ]] || : > secrets/$f; done
[[ "${1:-}" != prepare ]] || exit 0

. ./.env
. services/lib.sh
U=http://umami:3000
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
# call <token> <pfad> [weitere curl-Argumente]; Inhalt kommt über die Standardeingabe (kein Passwort in der Prozessliste)
post() { ic -s -X POST "$U$2" -H "Authorization: Bearer $1" -H 'Content-Type: application/json' --data-binary @-; }
json() { python3 -c 'import json,sys; a=sys.argv[1:]; print(json.dumps({k: open(v[1:]).read().strip() if v.startswith("@") else v for k, v in zip(a[::2], a[1::2])}))' "$@"; }
login() { json username "$1" password "$2" | post - /api/auth/login | js 'd.get("token","")'; }
gilt() { [[ -n "$1" ]] && ic -fsS -o /dev/null -X "$2" "$U$3" -H "Authorization: Bearer $1" </dev/null 2>/dev/null; }

wait_for umami "$WAIT" ic -fsS -o /dev/null "$U/api/heartbeat" || exit 1
for f in umami_admin_password umami_cmx_password; do [[ -s secrets/$f ]] || rnd 24 > secrets/$f; done

# Administrator: Umami legt ihn beim ersten Start mit einem bekannten Passwort an
A="$(login admin @secrets/umami_admin_password)"
if [[ -z "$A" ]]; then
  A="$(login admin umami)"
  [[ -n "$A" ]] && A="$(json currentPassword umami newPassword @secrets/umami_admin_password | post "$A" /api/me/password | js 'd.get("token","")')"
fi
[[ -n "$A" ]] || { echo "✗ Umami: Anmeldung des Administrators fehlgeschlagen"; exit 1; }

C="$(cat secrets/umami_ui_token)"
if ! gilt "$C" POST /api/auth/verify; then
  C="$(login cmx @secrets/umami_cmx_password)"
  if [[ -z "$C" ]]; then
    json username cmx password @secrets/umami_cmx_password role user | post "$A" /api/users >/dev/null
    C="$(login cmx @secrets/umami_cmx_password)"
  fi
  [[ -n "$C" ]] || { echo "✗ Umami: Benutzer „cmx“ nicht angelegt"; exit 1; }
  # gleiche Datei (Inode) überschreiben, damit Caddy den neuen Inhalt ohne Neustart sieht
  printf '%s' "$C" > secrets/umami_ui_token
fi

rc=0
if ! gilt "$(cat secrets/umami_api_key)" GET '/api/websites?pageSize=1'; then
  K="$(json name 'CMX One' | post "$C" /api/me/api-keys | js 'd.get("key","")')"
  [[ -n "$K" ]] || { echo "✗ Umami: kein Schlüssel für CMX One erhalten"; exit 1; }
  printf '%s' "$K" > secrets/umami_api_key; rc=10
fi
chmod 644 secrets/umami_api_key   # Docker-Secret für die App (wie die übrigen Schlüssel)
echo "✓ Umami: Besucherstatistik eingerichtet"
exit $rc
