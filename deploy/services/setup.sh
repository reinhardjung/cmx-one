#!/usr/bin/env bash
# Phase 7: Zusatzdienste einrichten (wiederholbar). Aufruf als root aus deploy/: services/setup.sh
# Liest deploy/.env (CMX_BASE_DOMAIN, CMX_SERVICES …), legt Secrets unter deploy/secrets/ an (nie ausgegeben),
# richtet die Pocket-ID-Anmeldung der Schranke ein, startet die Dienste und bindet den eigenen Server ein.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
. ./.env
BASE="${CMX_BASE_DOMAIN:?CMX_BASE_DOMAIN fehlt in deploy/.env}"
SERVICES="${CMX_SERVICES:-gate uptime beszel patchmon wazuh fleet meet video display mail git}"
HOSTNAME_FQDN="$(hostname -f)"
NET="cmx-one_internal"
rnd() { openssl rand -hex "${1:-24}"; }
set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi; }
has() { [[ " $SERVICES " == *" $1 "* ]]; }
ic() { docker run --rm -i --network "$NET" curlimages/curl:8.11.1 "$@"; }
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
ok() { echo "✓ $*"; }

# Forgejo gehört zum Standard (Websites = Astro-Instanzen); ältere Installationen ohne „git“ bekommen es dazu
[[ " $SERVICES " == *" git "* || "${CMX_NO_GIT:-0}" == "1" ]] || SERVICES+=" git"
set_env CMX_SERVICES "\"$SERVICES\""
# Sicherungsdienst (Kopia) gehört zum Standard; S3-Zugang und Repository-Passwort trägt man in CMX unter Backup ein
if ! grep -q '^CMX_KOPIA=' .env; then set_env CMX_KOPIA 1; fi
# Fernwartung (RustDesk-Server) gehört zum Standard (Entscheid 14.12.2026); abschalten nur mit CMX_RUSTDESK=0 in deploy/.env
if ! grep -q '^CMX_RUSTDESK=' .env; then set_env CMX_RUSTDESK 1; fi
if grep -q '^CMX_RUSTDESK=1' .env; then
  grep -q '^CMX_RUSTDESK_HOST=.' .env || set_env CMX_RUSTDESK_HOST "remote.$BASE"
  # RustDesk braucht eigene Ports (ID/Rendezvous 21115–21116, Relay 21117)
  if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
    ufw allow 21115:21117/tcp >/dev/null && ufw allow 21116/udp >/dev/null && ok "Fernwartung: Ports 21115–21117 in der Firewall geöffnet"
  fi
fi
set_env CMX_UPTIME_HOST "uptime.$BASE"
set_env CMX_BESZEL_HOST "beszel.$BASE"
has patchmon && set_env CMX_PATCHMON_HOST "patch.$BASE"
has wazuh && set_env CMX_WAZUH_HOST "secure.$BASE"
if has meet; then
  # MiroTalk gibt es nur als „latest“: eine laufende Installation behält ihr aktuelles Abbild (per Digest), statt auf
  # den Standard-Digest in services/meet/compose.yaml zurückzufallen
  if ! grep -q '^CMX_MEET_IMAGE=' .env && docker ps --format '{{.Names}}' | grep -qx cmx-one-mirotalk-1; then
    cur="$(docker inspect --format '{{index .RepoDigests 0}}' "$(docker inspect --format '{{.Image}}' cmx-one-mirotalk-1)" 2>/dev/null || true)"
    [[ "$cur" == mirotalk/sfu@sha256:* ]] && set_env CMX_MEET_IMAGE "$cur"
  fi
  set_env CMX_MEET_HOST "meet.$BASE"; set_env CMX_MEET_URL "https://meet.$BASE"
  grep -q '^CMX_PUBLIC_IP=' .env || set_env CMX_PUBLIC_IP "$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')"
  [[ -s secrets/meet.env ]] || (umask 077; printf 'JWT_SECRET=%s\n' "$(rnd 32)" > secrets/meet.env)
fi
if has video; then
  set_env CMX_FRIGATE_HOST "video.$BASE"; set_env CMX_FRIGATE_URL http://frigate:5000; set_env CMX_FRIGATE_PUBLIC_URL "https://video.$BASE"
fi
has display && set_env CMX_DISPLAY_HOST "display.$BASE"
has git && set_env CMX_GIT_HOST "git.$BASE"
has mail && { set_env CMX_MAIL_HOST "mail.$BASE"; set_env CMX_WEBMAIL_HOST "webmail.$BASE"; }
if has fleet; then
  set_env CMX_FLEET_HOST "fleet.$BASE"
  [[ -s secrets/fleet-db.env ]] || (umask 077; FP="$(rnd 24)"; printf 'MYSQL_PASSWORD=%s\nMYSQL_ROOT_PASSWORD=%s\n' "$FP" "$(rnd 24)" > secrets/fleet-db.env
    printf 'FLEET_MYSQL_PASSWORD=%s\nFLEET_SERVER_PRIVATE_KEY=%s\n' "$FP" "$(rnd 32)" > secrets/fleet.env)
fi
. ./.env

# Platzhalter, damit Compose die Dateien schon vor der Einrichtung findet
[[ -e secrets/install_notes.json ]] || { echo '[]' > secrets/install_notes.json; chmod 644 secrets/install_notes.json; }
for f in display-oidc.env wazuh_cmx_alarm_key patchmon_cmx_alarm_key forgejo_token forgejo_deploy_token forgejo_package_token forgejo_oidc_secret fleet_ui_token gate.env beszel.env beszel-agent.env beszel_readonly_password kuma_api_key patchmon.env patchmon-db.env patchmon-redis.env; do [[ -e secrets/$f ]] || : > secrets/$f; done
# Alarmregeln (alert-rules.ts): Alarm-Schlüssel für Wazuh und PatchMon (Wazuh liest seinen beim Start)
for f in wazuh_cmx_alarm_key patchmon_cmx_alarm_key; do [[ -s secrets/$f ]] || { rnd 32 > secrets/$f; chmod 644 secrets/$f; }; done
# Wazuh braucht Zertifikate und Zugänge, bevor Compose die Dienstdateien liest
has wazuh && bash services/wazuh/prepare.sh </dev/null

# ------------------------------------------------------------------ Pocket ID: Client der Schranke, Admin-E-Mail
pid="http://127.0.0.1:${CMX_POCKETID_PORT:-1411}"
key="$(rnd 32)"
close_api() { CMX_POCKETID_STATIC_API_KEY= ./cmx.sh compose up -d --wait pocket-id >/dev/null 2>&1 || true; }
trap close_api EXIT
CMX_POCKETID_STATIC_API_KEY="$key" ./cmx.sh compose up -d --wait pocket-id >/dev/null
cbs=""; for h in uptime beszel patch secure fleet video; do cbs+="https://$h.$BASE/oauth2/callback,"; done
printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://uptime.$BASE" --client-id cmx-apps \
  --name "CMX Dienste" --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "$cbs" --logout-callback "${CMX_PUBLIC_ORIGIN}/" \
  --launch "${CMX_PUBLIC_ORIGIN}/" --no-backchannel --secret-file secrets/gate_client_secret
if has patchmon; then
  printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://patch.$BASE" --client-id cmx-patchmon --name PatchMon \
    --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "https://patch.$BASE/api/v1/auth/oidc/callback" --no-backchannel --secret-file secrets/patchmon_oidc_secret
fi
if has display; then
  # ScreenTinker: Anmeldung über Pocket ID (Knopf „Mit CMX One anmelden“), nur cmx_admin; Konto wird über die E-Mail verknüpft
  printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://display.$BASE" --client-id cmx-display --name "ScreenTinker" \
    --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin}" --callback "https://display.$BASE/api/auth/oidc/pocketid/callback" --launch "https://display.$BASE/app" \
    --no-backchannel --secret-file secrets/display_oidc_secret
  (umask 077; printf 'OIDC_PROVIDERS=pocketid\nOIDC_POCKETID_ISSUER=https://login.%s\nOIDC_POCKETID_CLIENT_ID=cmx-display\nOIDC_POCKETID_CLIENT_SECRET=%s\nOIDC_POCKETID_NAME=Mit CMX One anmelden\nOIDC_POCKETID_ASSUME_EMAIL_VERIFIED=true\n' \
    "$BASE" "$(cat secrets/display_oidc_secret)" > secrets/display-oidc.env)
fi
if has git; then
  # Forgejo: Anmeldung über Pocket ID für Administratoren (cmx_admin → Forgejo-Admin) und Kunden (cmx_git)
  printf '%s\n' "$key" | python3 pocket-client.py --pocket "$pid" --origin "https://git.$BASE" --client-id cmx-git --name "Forgejo (Git)" \
    --groups "${CMX_OIDC_GROUP_ADMIN:-cmx_admin},cmx_git" --create-groups --friendly "cmx_git=Git (Forgejo)" \
    --callback "https://git.$BASE/user/oauth2/pocketid/callback" --launch "https://git.$BASE/" --no-backchannel --no-pkce --secret-file secrets/forgejo_oidc_secret
fi
ADMIN_EMAIL="$(curl -fsS -H "X-API-Key: $key" "$pid/api/users?pagination%5Blimit%5D=100" | js '[u["email"] for u in d.get("data",[]) if u.get("isAdmin") and u.get("email")][0]')"
[[ -n "$ADMIN_EMAIL" ]] || { echo "✗ Kein Pocket-ID-Administrator mit E-Mail gefunden"; exit 1; }
set_env CMX_ADMIN_EMAIL "$ADMIN_EMAIL"
close_api; trap - EXIT
ok "Pocket ID: Client cmx-apps, Administrator-E-Mail übernommen"

# ------------------------------------------------------------------ Secrets der Dienste (einmalig)
[[ -s secrets/gate_cookie_secret ]] || rnd 16 > secrets/gate_cookie_secret
printf 'OAUTH2_PROXY_CLIENT_SECRET=%s\nOAUTH2_PROXY_COOKIE_SECRET=%s\n' "$(cat secrets/gate_client_secret)" "$(cat secrets/gate_cookie_secret)" > secrets/gate.env
[[ -s secrets/beszel_admin_password ]] || rnd > secrets/beszel_admin_password
[[ -s secrets/beszel_readonly_password ]] || rnd > secrets/beszel_readonly_password
printf 'USER_EMAIL=%s\nUSER_PASSWORD=%s\n' "$ADMIN_EMAIL" "$(cat secrets/beszel_admin_password)" > secrets/beszel.env
[[ -f secrets/beszel-agent.env ]] || : > secrets/beszel-agent.env
[[ -s secrets/kuma_admin_password ]] || rnd > secrets/kuma_admin_password
[[ -f secrets/kuma_api_key ]] || : > secrets/kuma_api_key
if has patchmon; then
  for f in patchmon_db_password patchmon_redis_password; do [[ -s secrets/$f ]] || rnd 32 > secrets/$f; done
  for f in patchmon_jwt patchmon_ai_key patchmon_session; do [[ -s secrets/$f ]] || rnd 64 > secrets/$f; done
  PDB="$(cat secrets/patchmon_db_password)"; PR="$(cat secrets/patchmon_redis_password)"
  printf 'POSTGRES_DB=patchmon\nPOSTGRES_USER=patchmon\nPOSTGRES_PASSWORD=%s\n' "$PDB" > secrets/patchmon-db.env
  printf 'REDIS_PASSWORD=%s\n' "$PR" > secrets/patchmon-redis.env
  cat > secrets/patchmon.env <<PM
PORT=3000
APP_ENV=production
POSTGRES_HOST=patchmon-db
POSTGRES_USER=patchmon
POSTGRES_DB=patchmon
POSTGRES_PASSWORD=$PDB
DATABASE_URL=postgresql://patchmon:$PDB@patchmon-db:5432/patchmon?sslmode=disable
REDIS_HOST=patchmon-redis
REDIS_PORT=6379
REDIS_PASSWORD=$PR
JWT_SECRET=$(cat secrets/patchmon_jwt)
AI_ENCRYPTION_KEY=$(cat secrets/patchmon_ai_key)
SESSION_SECRET=$(cat secrets/patchmon_session)
CORS_ORIGIN=https://patch.$BASE
FRONTEND_URL=https://patch.$BASE
SERVER_URL=https://patch.$BASE
TRUST_PROXY=true
TRUSTED_PROXY_RANGES=172.16.0.0/12,10.0.0.0/8,192.168.0.0/16
ENABLE_HSTS=true
OIDC_ENABLED=true
OIDC_ISSUER_URL=${CMX_OIDC_ISSUER}
OIDC_CLIENT_ID=cmx-patchmon
OIDC_CLIENT_SECRET=$(cat secrets/patchmon_oidc_secret 2>/dev/null)
OIDC_REDIRECT_URI=https://patch.$BASE/api/v1/auth/oidc/callback
OIDC_SCOPES=openid email profile groups
OIDC_AUTO_CREATE_USERS=true
OIDC_DEFAULT_ROLE=readonly
OIDC_SYNC_ROLES=true
OIDC_ADMIN_GROUP=${CMX_OIDC_GROUP_ADMIN:-cmx_admin}
OIDC_SUPERADMIN_GROUP=${CMX_OIDC_GROUP_ADMIN:-cmx_admin}
OIDC_TRUST_UNVERIFIED_EMAIL=true
OIDC_BUTTON_TEXT=Anmelden mit Pocket ID
OIDC_POST_LOGOUT_URI=${CMX_PUBLIC_ORIGIN}/
PM
fi

echo "== Dienste starten"
./cmx.sh up >/dev/null
ok "Dienste gestartet: $SERVICES"

# ------------------------------------------------------------------ Beszel: Lesebenutzer, Agent, eigener Server
if has beszel; then
  B=http://beszel:8090; AP="$(cat secrets/beszel_admin_password)"; RP="$(cat secrets/beszel_readonly_password)"
  for i in $(seq 1 60); do ic -fsS -o /dev/null "$B/api/health" 2>/dev/null && break; sleep 2; done
  ST=$(ic -fsS -X POST "$B/api/collections/_superusers/auth-with-password" -H 'Content-Type: application/json' -d "{\"identity\":\"$ADMIN_EMAIL\",\"password\":\"$AP\"}" | js 'd["token"]')
  U=$(ic -fsS -X POST "$B/api/collections/users/auth-with-password" -H 'Content-Type: application/json' -d "{\"identity\":\"$ADMIN_EMAIL\",\"password\":\"$AP\"}")
  AID=$(echo "$U" | js 'd["record"]["id"]'); UT=$(echo "$U" | js 'd["token"]')
  RO="cmx-readonly@$BASE"
  RID=$(ic -fsS "$B/api/collections/users/records?filter=(email='$RO')" -H "Authorization: $ST" | js '(d["items"] or [{"id":""}])[0]["id"]')
  [[ -n "$RID" ]] || RID=$(ic -fsS -X POST "$B/api/collections/users/records" -H "Authorization: $ST" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$RO\",\"password\":\"$RP\",\"passwordConfirm\":\"$RP\",\"role\":\"readonly\",\"verified\":true}" | js 'd["id"]')
  KEY=$(ic -fsS "$B/api/beszel/getkey" -H "Authorization: $UT" | js 'd["key"]')
  if [[ -n "$KEY" ]]; then printf 'KEY="%s"\n' "$KEY" > secrets/beszel-agent.env; ./cmx.sh compose up -d --force-recreate beszel-agent >/dev/null; fi
  # Name nach dem Schema „Domain · Typ“ (eigener Server = ONE); frühere Installationen hiessen wie der Hostname
  SN="$BASE · ONE"; q() { python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"; }
  N=$(ic -fsS "$B/api/collections/systems/records?filter=$(q "(name='$SN')")" -H "Authorization: $ST" | js 'd["totalItems"]')
  OLD=$(ic -fsS "$B/api/collections/systems/records?filter=$(q "(name='$HOSTNAME_FQDN')")" -H "Authorization: $ST" | js '(d["items"] or [{"id":""}])[0]["id"]')
  if [[ "$N" == "0" && -n "$OLD" ]]; then
    ic -fsS -o /dev/null -X PATCH "$B/api/collections/systems/records/$OLD" -H "Authorization: $ST" -H 'Content-Type: application/json' -d "{\"name\":\"$SN\"}"
  elif [[ "$N" == "0" ]]; then
    ic -fsS -o /dev/null -X POST "$B/api/collections/systems/records" -H "Authorization: $ST" -H 'Content-Type: application/json' \
      -d "{\"name\":\"$SN\",\"host\":\"/beszel_socket/beszel.sock\",\"port\":\"45876\",\"users\":[\"$AID\",\"$RID\"]}"
  fi
  set_env CMX_BESZEL_URL http://beszel:8090; set_env CMX_BESZEL_EMAIL "$RO"; set_env CMX_BESZEL_PASSWORD_FILE /run/secrets/beszel_readonly_password
  ok "Beszel: eigener Server $BASE · ONE ($HOSTNAME_FQDN), Lesebenutzer $RO"
fi

# ------------------------------------------------------------------ PatchMon: Dienst-Administrator, eigener Server per Agent
if has patchmon; then bash services/patchmon/bootstrap.sh </dev/null || true; fi

# ------------------------------------------------------------------ FleetDM: Administrator, eigener Server per fleetd
if has fleet; then bash services/fleet/bootstrap.sh </dev/null || true; fi

# ------------------------------------------------------------------ Stalwart: Zertifikat und Hostname
if has mail; then bash services/mail/bootstrap.sh </dev/null || true; fi

# ------------------------------------------------------------------ Wazuh: Agent auf dem eigenen Server
if has wazuh; then bash services/wazuh/agent.sh </dev/null || true; fi
# Wazuh: neue Indexer-Benutzer (cmx-reader für den Bereich Monitoring) in die laufende Sicherheitskonfiguration übernehmen
if has wazuh && [[ -e secrets/wazuh/reload_users ]]; then
  C=/usr/share/wazuh-indexer/config/certs
  if ./cmx.sh compose exec -T wazuh-indexer bash -c "JAVA_HOME=/usr/share/wazuh-indexer/jdk /usr/share/wazuh-indexer/plugins/opensearch-security/tools/securityadmin.sh \
      -f /usr/share/wazuh-indexer/config/opensearch-security/internal_users.yml -t internalusers -icl -nhnv \
      -cacert $C/root-ca.pem -cert $C/admin.pem -key $C/admin-key.pem" </dev/null >/dev/null 2>&1; then
    rm -f secrets/wazuh/reload_users; ok "Wazuh: Lesebenutzer cmx-reader für das Monitoring eingerichtet"
  else echo "✗ Wazuh: Indexer-Benutzer nicht übernommen (wird beim nächsten Lauf wiederholt)"; fi
fi

# ------------------------------------------------------------------ ScreenTinker: erstes Konto sofort belegen, Token für CMX
if has display && ! grep -q '^CMX_SCREENTINKER_TOKEN=st_' .env; then
  [[ -s secrets/screentinker_admin_password ]] || (umask 077; rnd 24 > secrets/screentinker_admin_password)
  SP="$(cat secrets/screentinker_admin_password)"; T=http://screentinker:3001/api
  CMX_ST_DISABLE_REGISTRATION=false ./cmx.sh compose up -d screentinker >/dev/null 2>&1
  for i in $(seq 1 60); do ic -fsS -o /dev/null http://screentinker:3001/ 2>/dev/null && break; sleep 2; done
  J=$(ic -sS -X POST "$T/auth/register" -H 'Content-Type: application/json' -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$SP\",\"name\":\"CMX Administrator\"}" | js 'd.get("token","")')
  [[ -n "$J" ]] || J=$(ic -sS -X POST "$T/auth/login" -H 'Content-Type: application/json' -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$SP\"}" | js 'd.get("token","")')
  TK=$(ic -sS -X POST "$T/tokens" -H "Authorization: Bearer $J" -H 'Content-Type: application/json' -d '{"name":"cmx-one","scope":"write"}' | js 'd.get("token","")')
  if [[ "$TK" == st_* ]]; then
    set_env CMX_SCREENTINKER_URL http://screentinker:3001; set_env CMX_SCREENTINKER_TOKEN "$TK"; set_env CMX_SCREENTINKER_PUBLIC_URL "https://display.$BASE"
    ok "ScreenTinker: Administrator $ADMIN_EMAIL, Token für CMX"
  else echo "✗ ScreenTinker: Konto oder Token nicht angelegt"; fi
fi
# Registrierung immer geschlossen (auch nach einem früheren Lauf mit offener Registrierung)
if has display; then ./cmx.sh compose up -d screentinker >/dev/null 2>&1; ok "ScreenTinker: Registrierung geschlossen"; fi

# ------------------------------------------------------------------ Termix (Terminal) und Ollama (KI), falls aktiv
if [[ "${CMX_TERMIX:-0}" == "1" && ! -s secrets/termix.json ]]; then ./cmx.sh termix-setup </dev/null >/dev/null && ok "Termix eingerichtet (Anmeldung über Pocket ID)"; fi
if [[ "${CMX_OLLAMA:-0}" == "1" && -z "${CMX_AI_MODEL_DIGEST:-}" ]]; then
  m="${CMX_AI_MODEL:-qwen2.5:1.5b}"
  d="$(./cmx.sh ai-model "$m" </dev/null 2>/dev/null | sed -n 's/^  CMX_AI_MODEL_DIGEST=//p')"
  if [[ -n "$d" ]]; then set_env CMX_AI_URL http://ollama:11434; set_env CMX_AI_MODEL "$m"; set_env CMX_AI_MODEL_DIGEST "$d"; ok "Ollama: Modell $m freigegeben"; fi
fi

# ------------------------------------------------------------------ Uptime Kuma: Administrator, API-Schlüssel, Monitore aller Dienste
if has uptime; then
  . ./.env
  # Ziele: alle Dienste dieser Installation (öffentliche Adressen; geschützte antworten mit Weiterleitung zur Anmeldung)
  T="CMX One|${CMX_PUBLIC_ORIGIN}/api/v1/health|200-299;Pocket ID|${CMX_OIDC_ISSUER}/.well-known/openid-configuration|200-299"
  add_t() { [[ -n "$2" ]] && T+=";$1|https://$2/|200-399" || true; }
  add_t "Uptime Kuma" "${CMX_UPTIME_HOST:-}"; add_t "Beszel" "${CMX_BESZEL_HOST:-}"
  [[ "${CMX_TERMIX:-0}" == "1" ]] && add_t "Termix" "${CMX_TERMIX_HOST:-}"
  add_t "PatchMon" "${CMX_PATCHMON_HOST:-}"; add_t "Wazuh" "${CMX_WAZUH_HOST:-}"; add_t "FleetDM" "${CMX_FLEET_HOST:-}"
  add_t "MiroTalk" "${CMX_MEET_HOST:-}"; add_t "Stalwart" "${CMX_MAIL_HOST:-}"; add_t "Frigate" "${CMX_FRIGATE_HOST:-}"; add_t "ScreenTinker" "${CMX_DISPLAY_HOST:-}"
  for i in $(seq 1 60); do ic -fsS -o /dev/null http://uptime-kuma:3001/ 2>/dev/null && break; sleep 2; done
  KK=$(./cmx.sh compose exec -T -e P="$(cat secrets/kuma_admin_password)" -e T="$T" -e G="$BASE" -e NEEDKEY="$(grep -q '^CMX_UPTIME_KUMA_API_KEY_FILE=' .env && echo 0 || echo 1)" uptime-kuma node -e '
const io = require("socket.io-client"); const s = io("http://127.0.0.1:3001", { transports: ["websocket"] });
const emit = (...a) => Promise.race([new Promise(r => s.emit(...a, r)), new Promise(r => setTimeout(() => r({ ok: false, msg: "timeout " + a[0] }), 15000))]);
const fail = m => { console.error(m); process.exit(1); };
const http = (name, url, code) => ({ type: "http", name, url, method: "GET", interval: 60, retryInterval: 60, resendInterval: 0, maxretries: 1, timeout: 30,
  accepted_statuscodes: [code], notificationIDList: {}, ignoreTls: false, upsideDown: false, maxredirects: 0, expiryNotification: true,
  dns_resolve_type: "A", dns_resolve_server: "1.1.1.1", kafkaProducerBrokers: [], kafkaProducerSaslOptions: { mechanism: "None" }, kafkaProducerSsl: false,
  kafkaProducerAllowAutoTopicCreation: false, httpBodyEncoding: "json", conditions: [] });
let list = null; s.on("monitorList", (l) => { list = l; });
s.on("connect", async () => {
  // Kuma 2.x initialisiert die Datenbank beim ersten Start im Hintergrund: Einrichtung und Anmeldung bis zu 2 Min. wiederholen
  let l = { ok: false, msg: "" };
  for (let i = 0; i < 40 && !l.ok; i++) {
    await emit("setup", "admin", process.env.P);
    l = await emit("login", { username: "admin", password: process.env.P, token: "" });
    if (!l.ok) await new Promise(r => setTimeout(r, 3000));
  }
  if (!l.ok) fail("login " + l.msg);
  // Anmeldung macht die Schranke (cmx_gate, nur cmx_admin) – die eigene Anmeldung von Kuma abschalten
  const g = await emit("getSettings"); if (g.ok && !g.data.disableAuth) { const r = await emit("setSettings", { ...g.data, disableAuth: true }, process.env.P); if (!r.ok) console.error("disableAuth: " + r.msg); }
  for (let i = 0; i < 50 && !list; i++) await new Promise(r => setTimeout(r, 200));
  // Alle Monitore des eigenen Servers liegen in einer Gruppe mit dem Namen der Domain (später je Kunde eine eigene Gruppe)
  const mons = Object.values(list || {});
  let gid = (mons.find(m => m.type === "group" && m.name === process.env.G) || {}).id;
  if (!gid) { const a = await emit("add", { ...http(process.env.G, "", "200-299"), type: "group", url: null }); if (!a.ok) fail("gruppe " + a.msg); gid = a.monitorID; }
  for (const t of process.env.T.split(";")) {
    const [n, u, c] = t.split("|"); const m = mons.find(x => x.type !== "group" && x.name === n);
    if (!m) { const a = await emit("add", { ...http(n, u, c), parent: gid }); if (!a.ok) console.error("monitor " + n + ": " + a.msg); }
    else if (m.parent !== gid) { const e = await emit("editMonitor", { ...m, parent: gid }); if (!e.ok) console.error("gruppe " + n + ": " + e.msg); }
  }
  if (process.env.NEEDKEY === "1") { const k = await emit("addAPIKey", { name: "cmx-one", expires: null, active: true }); if (!k.ok) fail("key " + k.msg); console.log(k.key); } else console.log("ok");
  process.exit(0);
});
setTimeout(() => fail("timeout"), 300000);' </dev/null | tail -1 || true)
  if [[ "$KK" == uk* ]]; then printf '%s' "$KK" > secrets/kuma_api_key; set_env CMX_UPTIME_KUMA_URL http://uptime-kuma:3001; set_env CMX_UPTIME_KUMA_API_KEY_FILE /run/secrets/kuma_api_key; fi
  [[ "$KK" == uk* || "$KK" == ok ]] && ok "Uptime Kuma: Monitore abgeglichen" || echo "✗ Uptime Kuma nicht eingerichtet"
fi

# ------------------------------------------------------------------ Pocket-ID-Administratoren → Admin-Gruppe (nächtlich)
if [[ "${CMX_POCKETID:-0}" == "1" ]]; then
  cat > /etc/systemd/system/cmx-admin-sync.service <<UNIT
[Unit]
Description=CMX One: Pocket-ID-Administratoren in die Admin-Gruppe aufnehmen
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=$PWD
ExecStart=$PWD/cmx.sh admin-sync
UNIT
  cat > /etc/systemd/system/cmx-admin-sync.timer <<'UNIT'
[Unit]
Description=CMX One: Abgleich der Admin-Gruppe täglich
[Timer]
OnCalendar=*-*-* 03:40
RandomizedDelaySec=15m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload; systemctl enable --now cmx-admin-sync.timer >/dev/null 2>&1
  ok "Admin-Gruppe: täglicher Abgleich mit den Pocket-ID-Administratoren (cmx-admin-sync.timer)"
fi

# ------------------------------------------------------------------ Export der Zusatzdienste für die Sicherung (nächtlich)
mkdir -p backups/services backups/restore-services
cat > /etc/systemd/system/cmx-services-export.service <<UNIT
[Unit]
Description=CMX One: Daten der Zusatzdienste für die Sicherung exportieren
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=$PWD
ExecStart=$PWD/services/export.sh
UNIT
cat > /etc/systemd/system/cmx-services-export.timer <<'UNIT'
[Unit]
Description=CMX One: Export der Zusatzdienste täglich
[Timer]
OnCalendar=*-*-* 01:45
RandomizedDelaySec=10m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload; systemctl enable --now cmx-services-export.timer >/dev/null 2>&1
ok "Zusatzdienste: täglicher Export für die Sicherung (cmx-services-export.timer)"

# ------------------------------------------------------------------ Alarmregeln: Schlüssel in CMX, PatchMon-Abfrage
for src in wazuh patchmon; do
  has "$src" || continue
  h="$(tr -d '\n' < "secrets/${src}_cmx_alarm_key" | sha256sum | cut -c1-64)"
  ./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "INSERT INTO alarm_key (id, label, source, token_hash)
    VALUES (gen_random_uuid(), '${src^} (Einrichtung)', '$src', decode('$h', 'hex')) ON CONFLICT (token_hash) DO NOTHING" </dev/null \
    && ok "Alarmregeln: $src meldet an CMX" || echo "✗ Alarm-Schlüssel für $src nicht eingetragen"
done
if has patchmon; then
  cat > /etc/systemd/system/cmx-patchmon-alarms.service <<UNIT
[Unit]
Description=CMX One: PatchMon-Zustand an den Alarm-Eingang (Alarmregeln P1-P3)
After=docker.service
[Service]
Type=oneshot
ExecStart=$PWD/services/patchmon/alarms.sh
UNIT
  cat > /etc/systemd/system/cmx-patchmon-alarms.timer <<UNIT
[Unit]
Description=CMX One: PatchMon-Alarme und Monitoring alle 15 Minuten
[Timer]
OnCalendar=*:0/15
RandomizedDelaySec=60
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload; systemctl enable --now cmx-patchmon-alarms.timer >/dev/null 2>&1
  ok "Alarmregeln/Monitoring: PatchMon-Abfrage alle 15 Minuten (cmx-patchmon-alarms.timer)"
fi

# ------------------------------------------------------------------ Forgejo (Modul „Websites“): Tokens, Vorlage, Runner
if has git; then bash services/git/setup.sh </dev/null || echo "✗ Forgejo nicht vollständig eingerichtet (services/git/setup.sh erneut ausführen)"; fi

# ------------------------------------------------------------------ eigener Server in CMX (Zuordnung für Beszel)
# Name wie in Beszel („Domain · Typ“), damit die Zuordnung über den Namen greift (Beszel kennt nur den Unix-Socket)
./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "INSERT INTO server (id, name, status, hostname, notes)
  SELECT gen_random_uuid(), '$BASE · ONE', 'active', '$HOSTNAME_FQDN', 'CMX-One-Server dieser Installation'
  WHERE NOT EXISTS (SELECT 1 FROM server WHERE hostname = '$HOSTNAME_FQDN' AND deleted_at IS NULL);
  UPDATE server SET name = '$BASE · ONE', updated_at = now(), version = version + 1
  WHERE hostname = '$HOSTNAME_FQDN' AND name = '$HOSTNAME_FQDN' AND deleted_at IS NULL;
  UPDATE server SET ssh_user = '${SUDO_USER:-root}', updated_at = now(), version = version + 1
  WHERE hostname = '$HOSTNAME_FQDN' AND ssh_user = '' AND deleted_at IS NULL" </dev/null
ok "Eigener Server $BASE · ONE ($HOSTNAME_FQDN) in CMX"
# Entscheid 14.12.2026: der eigene Server bekommt den CMX-Zugang automatisch – CMX-Schlüssel beim SSH-Benutzer der
# Installation eintragen (root ist gesperrt) und den Host-Schlüssel bestätigen (er stammt von diesem Server selbst).
# CMX trägt den Server danach automatisch in Termix ein (Ordner <Domain>), ohne Klick.
own_user="$(sed -n 1p /etc/cmx-bootstrap-user 2>/dev/null)"; own_user="${own_user:-${SUDO_USER:-}}"
if [[ -n "$own_user" && "$own_user" != root && -s secrets/termix_ssh_key.pub ]] && id "$own_user" >/dev/null 2>&1; then
  own_home="$(getent passwd "$own_user" | cut -d: -f6)"; own_key="$(cut -d' ' -f1,2 secrets/termix_ssh_key.pub)"
  install -d -m 700 -o "$own_user" -g "$(id -gn "$own_user")" "$own_home/.ssh"
  touch "$own_home/.ssh/authorized_keys"; chown "$own_user:$(id -gn "$own_user")" "$own_home/.ssh/authorized_keys"; chmod 600 "$own_home/.ssh/authorized_keys"
  grep -qF "$own_key" "$own_home/.ssh/authorized_keys" || echo "$(cat secrets/termix_ssh_key.pub)" >> "$own_home/.ssh/authorized_keys"
  own_fp="$(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null | awk '{print $2}')"
  ./cmx.sh compose exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 -c "UPDATE server SET ssh_user = '$own_user',
    access_fingerprint = COALESCE(access_fingerprint, NULLIF('$own_fp', '')),
    access_verified_at = CASE WHEN '$own_fp' <> '' THEN COALESCE(access_verified_at, now()) ELSE access_verified_at END, updated_at = now(), version = version + 1
    WHERE hostname = '$HOSTNAME_FQDN' AND deleted_at IS NULL" </dev/null \
    && ok "Eigener Server: CMX-Zugang für $own_user eingerichtet (erscheint automatisch in Termix)"
fi

# ------------------------------------------------------------------ Instanzschlüssel für den Betreiber verschlüsseln (age)
# Nur mit dem privaten Schlüssel des Betreibers lesbar; kommt in jede Sicherung und als Anhang in die Betreiber-Mail.
# Siehe docs/WIEDERHERSTELLUNGSSCHLUESSEL.md
if [[ -n "${CMX_RECOVERY_RECIPIENTS:-}" && -s secrets/instance_key ]]; then
  command -v age >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq age >/dev/null 2>&1
  want="$(printf '%s' "$CMX_RECOVERY_RECIPIENTS" | sha256sum | cut -c1-16)"
  if [[ ! -s secrets/instance_key.age || "$(cat secrets/instance_key.age.recipients 2>/dev/null)" != "$want" ]]; then
    args=(); for r in $CMX_RECOVERY_RECIPIENTS; do args+=(-r "$r"); done
    if age "${args[@]}" -o secrets/instance_key.age.neu secrets/instance_key; then
      mv secrets/instance_key.age.neu secrets/instance_key.age; chmod 600 secrets/instance_key.age; echo "$want" > secrets/instance_key.age.recipients
      ok "Instanzschlüssel für den Betreiber verschlüsselt (secrets/instance_key.age)"
    else rm -f secrets/instance_key.age.neu; echo "✗ Instanzschlüssel nicht verschlüsselt (CMX_RECOVERY_RECIPIENTS prüfen)"; fi
  fi
else
  echo "– Kein Wiederherstellungsschlüssel des Betreibers (CMX_RECOVERY_RECIPIENTS): Instanzschlüssel selbst sichern"
fi

# ------------------------------------------------------------------ Zugänge in den Tresor, Übersicht an den Betreiber
python3 services/install-report.py notes
set_env CMX_INSTALL_NOTES_FILE /run/secrets/install_notes

./cmx.sh up >/dev/null
ok "Fertig – App mit den Anbindungen neu gestartet"
python3 services/install-report.py mail || echo "✗ Übersicht an den Betreiber nicht versendet"
