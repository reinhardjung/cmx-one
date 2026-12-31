#!/usr/bin/env bash
# Gemeinsamer VPN-Server (Regel 181, 31.12.2026) – aufgerufen vom Installer («Gemeinsamer VPN-Server») und von Timern, als root:
#   anmeldung            Pocket ID starten, Gruppen und den Client für NetBird anlegen
#   up                   alles starten bzw. abgleichen: Container, NetBird, dieser Server im VPN, Sperre von SSH, Timer
#   code <domain>        Beitrittscode für den CMX-One-Server dieser Hauptdomain (gilt einmal, 7 Tage)
#   server               aufgenommene CMX-One-Server
#   status               Stand in wenigen Zeilen
#   pflege               (alle 5 Minuten) Benutzer, Schlüssel, Adressen im VPN, Sperre
#   nacht                (täglich) Administratoren aus Pocket ID übernehmen, verschlüsselte Sicherung
#   sicherung            verschlüsselte Sicherung; mit CMX_VPN_S3_* in deploy/.env zusätzlich in einen S3-Speicher
#   zurueckspielen <f>   Sicherung einspielen, auch auf einem frisch installierten Server (Passwort über stdin)
#   aktualisieren <v>    Betriebsdateien und Abbilder der Version <v> von CMX One, mit Sicherung und Rückweg
# Nie automatisch: Updates löst immer ein Mensch aus. Sicherheitsupdates von Ubuntu laufen automatisch (Installer).
set -euo pipefail
cd "$(dirname "$0")/.."
umask 022
[[ -f .env ]] || { echo "✗ deploy/.env fehlt (Installer nochmals starten)"; exit 1; }
set -a; . ./.env; set +a
[[ "${CMX_ROLLE:-}" == vpn ]] || { echo "✗ Das ist kein gemeinsamer VPN-Server"; exit 1; }
ok() { echo "✓ $*"; }
fehler() { echo "✗ $*" >&2; exit 1; }
compose() { docker compose -f vpn-server/compose.yaml "$@"; }
geheim() { [[ -s "secrets/$1" ]] || (umask 077; openssl rand -base64 32 | tr -d '\n' > "secrets/$1"); }
PID_URL="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}"
sperren() { exec 7>/run/cmx-vpn-server.lock; flock -w 900 7 || fehler "Ein anderer Lauf ist noch nicht fertig"; }

# Pocket ID kurz mit einem einmaligen API-Schlüssel starten, <befehl> bekommt ihn über stdin, danach ohne Schlüssel weiter
mit_schluessel() {
  local key rc=0 code; key="$(openssl rand -hex 32)"
  CMX_POCKETID_STATIC_API_KEY="$key" compose up -d --wait pocket-id >/dev/null 2>&1 || rc=1
  if ((rc == 0)); then printf '%s\n' "$key" | "$@" || rc=1; fi
  CMX_POCKETID_STATIC_API_KEY= compose up -d --wait pocket-id >/dev/null 2>&1 || rc=1
  code="$(printf 'header = "X-API-Key: %s"\n' "$key" | curl -s -o /dev/null -w '%{http_code}' -m 10 -K - "$PID_URL/api/admin/users" || true)"
  [[ "$code" == 401 || "$code" == 403 ]] || echo "! Der einmalige API-Schlüssel antwortet noch ($code), Pocket ID prüfen" >&2
  return $rc
}
gruppen() {
  local a=(--pocket "$PID_URL" --origin "https://$CMX_VPN_HOST" --groups cmx_admin)
  local key; read -r key
  printf '%s\n' "$key" | python3 pocket-client.py "${a[@]}" --client-id cmx-netbird --name "NetBird (VPN)" --create-groups --bootstrap-admins --sync-admins \
    --verify-admin-emails --callback "https://$CMX_VPN_HOST/oauth2/callback" --launch "https://$CMX_VPN_HOST/" --no-backchannel --no-pkce \
    --secret-file secrets/netbird_oidc_secret >/dev/null || return 1
  printf '%s\n' "$key" | python3 pocket-client.py "${a[@]}" --tool-groups tool-groups.txt --verify-admin-emails --member-lists secrets/netbird_users.json >/dev/null
}
anmeldung() {
  mkdir -p secrets vpn; chmod 700 . secrets
  geheim pocketid_encryption_key; chmod 644 secrets/pocketid_encryption_key   # im Container liest es Benutzer 65532; der Ordner bleibt 0700
  geheim sicherung_passwort
  bash services/vpn/config.sh || [[ $? == 10 ]]
  mit_schluessel gruppen || fehler "Pocket ID nicht eingerichtet (docker logs cmx-vpn-pocket-id-1)"
  ok "Anmeldung (Pocket ID) eingerichtet"
}
einheit() {  # einheit <name> <befehl> <zeitplan …>
  local n="$1" c="$2"; shift 2
  printf '[Unit]\nDescription=CMX VPN-Server: %s\nAfter=docker.service netbird.service\n[Service]\nType=oneshot\nExecStart=/bin/bash %s/vpn-server/vpn.sh %s\n' "$c" "$PWD" "$c" > "/etc/systemd/system/$n.service"
  { printf '[Unit]\nDescription=CMX VPN-Server: %s\n[Timer]\n' "$c"; printf '%s\n' "$@"; printf '[Install]\nWantedBy=timers.target\n'; } > "/etc/systemd/system/$n.timer"
}
up() {
  local rc=0
  [[ -s secrets/netbird_oidc_secret ]] || anmeldung
  bash services/vpn/config.sh || rc=$?
  [[ $rc == 0 || $rc == 10 ]] || fehler "NetBird: Konfiguration nicht geschrieben"
  compose up -d --wait || fehler "Container starten nicht (docker compose -f vpn-server/compose.yaml logs)"
  [[ $rc == 0 ]] || compose up -d --force-recreate netbird >/dev/null 2>&1
  python3 services/vpn/netbird.py setup || exit 1
  if [[ ! -e secrets/netbird_local_off ]]; then
    (umask 077; : > secrets/netbird_local_off)
    rc=0; bash services/vpn/config.sh || rc=$?
    [[ $rc == 0 ]] || compose up -d --force-recreate netbird >/dev/null 2>&1
    python3 services/vpn/netbird.py users >/dev/null || exit 1
  fi
  ok "NetBird läuft, Anmeldung nur über Pocket ID"
  local i
  for i in $(seq 1 40); do curl -fsS -m 8 -o /dev/null "https://$CMX_VPN_HOST/oauth2/.well-known/openid-configuration" 2>/dev/null && break; ((i < 40)) || fehler "https://$CMX_VPN_HOST antwortet nicht (DNS-Eintrag, Ports 80 und 443 beim Anbieter)"; sleep 6; done
  bash services/vpn/client.sh | grep -v '^ip=' || fehler "Dieser Server kommt nicht ins VPN"
  if [[ -d /run/systemd/system ]]; then
    einheit cmx-vpn-lock pflege OnBootSec=2min OnUnitActiveSec=5min
    einheit cmx-vpn-nacht nacht 'OnCalendar=*-*-* 03:10:00' RandomizedDelaySec=20min Persistent=true
    systemctl daemon-reload; systemctl enable --now cmx-vpn-lock.timer cmx-vpn-nacht.timer >/dev/null 2>&1
  fi
  pflege
}
pflege() {
  python3 services/vpn/netbird.py pflege || true
  python3 services/vpn/netbird.py zonen || true
  bash services/vpn/lock.sh
}
s3() {  # s3 <datei>: hochladen; Zugang über eine Datei-Eingabe, nie als Argument
  [[ -n "${CMX_VPN_S3_URL:-}" && -s secrets/s3_zugang ]] || return 0
  [[ "$CMX_VPN_S3_URL" =~ ^https://[A-Za-z0-9./_-]+$ ]] || { echo "! CMX_VPN_S3_URL ungültig"; return 1; }
  printf 'user = "%s"\n' "$(cat secrets/s3_zugang)" | curl -fsS -m 600 -K - --aws-sigv4 "aws:amz:${CMX_VPN_S3_REGION:-us-east-1}:s3" -T "$1" "${CMX_VPN_S3_URL%/}/$(basename "$1")" -o /dev/null
}
sicherung() {
  local t f rc=0 v
  mkdir -p backups; chmod 700 backups
  geheim sicherung_passwort
  t="$(mktemp -d backups/.neu.XXXXXX)"; f="backups/cmx-vpn-$(date +%Y%m%d-%H%M%S).tar.gz.enc"
  # Datenbanken nur im Stillstand kopieren; bestehende VPN-Verbindungen laufen in diesen Sekunden weiter
  compose stop netbird pocket-id >/dev/null 2>&1
  for v in netbird_data pocketid; do
    docker run --rm --network none -v "cmx-vpn_$v:/d:ro" --entrypoint tar "${CMX_VPN_CADDY_IMAGE:-$(sed -n 's/.*CMX_VPN_CADDY_IMAGE:-\([^}]*\)}.*/\1/p' vpn-server/compose.yaml)}" -C /d -cf - . > "$t/$v.tar" || rc=1
  done
  compose up -d --wait netbird pocket-id >/dev/null 2>&1 || rc=1
  ((rc == 0)) || { rm -rf "$t"; fehler "Sicherung nicht vollständig, verworfen"; }
  cp .env "$t/env"; tar -cf "$t/secrets.tar" --exclude=secrets/sicherung_passwort secrets
  tar -C "$t" -czf - . | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass file:secrets/sicherung_passwort -out "$f.teil"
  rm -rf "$t"; chmod 600 "$f.teil"; mv "$f.teil" "$f"
  ls -1t backups/cmx-vpn-*.enc | tail -n +15 | xargs -r rm -f
  ok "Sicherung $f"
  if [[ -n "${CMX_VPN_S3_URL:-}" ]]; then if s3 "$f"; then ok "Sicherung ausgelagert"; else fehler "Sicherung nicht ausgelagert (Zugang zum Speicher prüfen)"; fi; fi
}
zurueckspielen() {
  local t v; [[ -f "${1:-}" ]] || fehler "Datei fehlt"
  t="$(mktemp -d)"; chmod 700 "$t"; trap 'rm -rf "'"$t"'"' EXIT
  (umask 077; if [[ -n "${CMX_AUS_SICHERUNG:-}" ]]; then cat secrets/sicherung_passwort; else head -n 1 | tr -d '\n'; fi > "$t/pw")
  mkdir "$t/d"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$t/pw" -in "$1" 2>/dev/null | tar -C "$t/d" -xzf - 2>/dev/null || fehler "Passwort falsch oder Datei beschädigt, nichts verändert"
  [[ -s "$t/d/netbird_data.tar" && -s "$t/d/pocketid.tar" && -s "$t/d/env" && -s "$t/d/secrets.tar" ]] || fehler "Sicherung unvollständig, nichts verändert"
  compose create netbird pocket-id >/dev/null 2>&1 || true
  compose stop netbird pocket-id >/dev/null 2>&1
  for v in netbird_data pocketid; do
    docker run --rm -i --network none -v "cmx-vpn_$v:/d" --entrypoint sh "${CMX_VPN_CADDY_IMAGE:-$(sed -n 's/.*CMX_VPN_CADDY_IMAGE:-\([^}]*\)}.*/\1/p' vpn-server/compose.yaml)}" -c 'find /d -mindepth 1 -delete; tar -C /d -xf -' < "$t/d/$v.tar"
  done
  tar -xf "$t/d/secrets.tar"; install -m 600 "$t/pw" secrets/sicherung_passwort; install -m 600 "$t/d/env" .env
  compose up -d --wait --force-recreate >/dev/null 2>&1 || fehler "Container starten nicht"
  ok "Sicherung eingespielt"
}
aktualisieren() {
  local v="${1:-}" tmp src alt bak
  [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fehler "Version fehlt"
  alt="${CMX_VERSION:-}"; tmp="$(mktemp -d)"
  curl -fsSL "https://codeload.github.com/reinhardjung/cmx-one/tar.gz/refs/tags/v$v" | tar -xz -C "$tmp" --wildcards '*/deploy/*' || { rm -rf "$tmp"; fehler "Version $v nicht ladbar, nichts verändert"; }
  src="$(find "$tmp" -mindepth 2 -maxdepth 2 -type d -name deploy | head -1)"
  [[ -s "$src/vpn-server/vpn.sh" ]] && bash -n "$src/vpn-server/vpn.sh" || { rm -rf "$tmp"; fehler "Version $v kennt den VPN-Server nicht, nichts verändert"; }
  docker compose --env-file .env -f "$src/vpn-server/compose.yaml" pull --quiet || { rm -rf "$tmp"; fehler "Abbilder nicht ladbar, nichts verändert"; }
  sicherung; bak="$(ls -1t backups/cmx-vpn-*.enc | head -1)"
  rm -rf ../deploy.alt; mkdir ../deploy.alt; chmod 700 ../deploy.alt
  tar --exclude=./backups --exclude=./secrets -cf - . | tar -xf - -C ../deploy.alt
  (cd "$src" && tar --exclude=./.env --exclude=./secrets --exclude=./backups -cf - .) | tar -xf - -C .
  rm -rf "$tmp"
  sed -i '/^CMX_VERSION=/d' .env; echo "CMX_VERSION=$v" >> .env
  if CMX_VERSION="$v" bash vpn-server/vpn.sh up; then ok "Version $v läuft"; return 0; fi
  echo "! Version $v läuft nicht, zurück auf ${alt:-den vorherigen Stand} …"
  tar -C ../deploy.alt -cf - . | tar -xf - -C .
  CMX_AUS_SICHERUNG=1 bash vpn-server/vpn.sh zurueckspielen "$bak" && bash vpn-server/vpn.sh up || true
  fehler "Aktualisierung zurückgenommen"
}
case "${1:-}" in
  anmeldung) sperren; anmeldung ;;
  up) sperren; up ;;
  code) sperren; python3 services/vpn/netbird.py code "${2:-}" ;;
  server) python3 services/vpn/netbird.py server ;;
  status) compose ps --format 'table {{.Service}}\t{{.Status}}'; sed -n 's/^reason=/SSH: /p' vpn/state 2>/dev/null; python3 services/vpn/netbird.py server ;;
  pflege) sperren; pflege ;;
  nacht) sperren; mit_schluessel gruppen || echo "! Administratoren nicht abgeglichen"; sicherung ;;
  sicherung) sperren; sicherung ;;
  zurueckspielen) sperren; zurueckspielen "${2:-}" ;;
  aktualisieren) aktualisieren "${2:-}" ;;
  *) sed -n '2,15p' "$0"; exit 2 ;;
esac
