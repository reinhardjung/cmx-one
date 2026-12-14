#!/usr/bin/env bash
# Testlabor einrichten (nur lokal, Mac mit OrbStack). Erzeugt Zugangsdaten (deploy/secrets/lab.env, nie ausgeben),
# trägt den Labor-Block in deploy/.env ein, startet den Stack mit den Testdiensten und richtet Beszel, Stalwart und
# MinIO per API ein. Uptime Kuma und ScreenTinker brauchen danach einmalig die Oberfläche (API-Schlüssel/Token):
#   deploy/lab/lab.sh setkey kuma <schlüssel>   |   deploy/lab/lab.sh setkey screentinker <st_…>
set -euo pipefail
cd "$(dirname "$0")/.."            # deploy/
SEC=secrets/lab.env
umask 077

rnd() { openssl rand -hex 24; }
set_env() {  # Wert in deploy/.env setzen (Werte ohne Sonderzeichen)
  if grep -q "^$1=" .env; then sed -i.bak "s|^$1=.*|$1=$2|" .env && rm -f .env.bak; else printf '%s=%s\n' "$1" "$2" >> .env; fi
}
dc() { ./cmx.sh compose "$@"; }
js() { python3 -c "
import json,sys
try:
    d=json.load(sys.stdin); print($1)
except Exception:
    print('')"; }
wait_http() {  # wait_http <url> <name>
  for i in $(seq 1 90); do
    if curl -fsS -o /dev/null "$1"; then return 0; fi; sleep 2
  done
  echo "✗ $2 antwortet nicht ($1)" >&2; return 1
}

if [[ "${1:-}" == "setkey" ]]; then
  case "${2:-}" in
    kuma) set_env CMX_UPTIME_KUMA_URL http://uptime-kuma:3001; set_env CMX_UPTIME_KUMA_API_KEY "$3" ;;
    screentinker) set_env CMX_SCREENTINKER_URL http://screentinker:3001; set_env CMX_SCREENTINKER_TOKEN "$3"
                  set_env CMX_SCREENTINKER_PUBLIC_URL https://display.cmx.local ;;
    *) echo "setkey kuma|screentinker <wert>" >&2; exit 2 ;;
  esac
  ./cmx.sh up; exit 0
fi

# 1) Zugangsdaten (einmalig)
if [[ ! -s $SEC ]]; then
  { echo "LAB_BESZEL_ADMIN_PASSWORD=$(rnd)"; echo "LAB_BESZEL_READONLY_PASSWORD=$(rnd)"
    echo "LAB_S3_SECRET_KEY=$(rnd)"; echo "LAB_MAIL_PASSWORD=$(rnd)"; echo "LAB_KOPIA_PASSWORD=$(rnd)"; } > $SEC
  echo "Zugangsdaten erzeugt: deploy/$SEC"
fi
for k in LAB_MEET_JWT_SECRET LAB_KUMA_PASSWORD LAB_ST_PASSWORD; do grep -q "^$k=" $SEC || echo "$k=$(openssl rand -hex 32)" >> $SEC; done
set -a; . ./$SEC; set +a

# 2) Labor-Block in deploy/.env
set_env CMX_COMPOSE_EXTRA lab/compose.lab.yaml
set_env LAB_BESZEL_ADMIN_EMAIL admin@cmx.lab
set_env LAB_BESZEL_ADMIN_PASSWORD "$LAB_BESZEL_ADMIN_PASSWORD"
set_env LAB_S3_ACCESS_KEY cmxlab
set_env LAB_MEET_JWT_SECRET "$LAB_MEET_JWT_SECRET"
set_env LAB_S3_SECRET_KEY "$LAB_S3_SECRET_KEY"
set_env CMX_KOPIA 1
set_env CMX_BACKUP_ALLOW_HTTP 1
set_env CMX_DAV_ALLOW_HTTP 1
set_env CMX_RUSTDESK 1
set_env CMX_RUSTDESK_HOST remote.cmx.local
set_env CMX_RUSTDESK_BIND 127.0.0.1
set_env CMX_MEET_URL https://meet.cmx.local
set_env CMX_FRIGATE_URL http://frigate:5000
set_env CMX_FRIGATE_PUBLIC_URL https://frigate.cmx.local
printf '{"identities":[{"name":"cmxlab","credentials":[{"accessKey":"cmxlab","secretKey":"%s"}],"actions":["Admin","Read","Write","List","Tagging"]}]}' "$LAB_S3_SECRET_KEY" > secrets/lab-s3.json
grep -q '^LAB_BESZEL_AGENT_KEY=' .env || set_env LAB_BESZEL_AGENT_KEY ''

echo "== Stack mit Testdiensten starten (erster Start lädt die Abbilder, dauert) =="
./cmx.sh up

# 3) Beszel: Benutzer „readonly“ für CMX, Agent-Schlüssel, System anlegen
echo "== Beszel einrichten =="
B=http://beszel.cmx.local
wait_http "$B/api/health" Beszel
ST=$(curl -fsS -X POST "$B/api/collections/_superusers/auth-with-password" -H 'Content-Type: application/json' \
  -d "{\"identity\":\"admin@cmx.lab\",\"password\":\"$LAB_BESZEL_ADMIN_PASSWORD\"}" | js 'd["token"]')
UT=$(curl -fsS -X POST "$B/api/collections/users/auth-with-password" -H 'Content-Type: application/json' \
  -d "{\"identity\":\"admin@cmx.lab\",\"password\":\"$LAB_BESZEL_ADMIN_PASSWORD\"}")
ADMIN_ID=$(echo "$UT" | js 'd["record"]["id"]'); UT=$(echo "$UT" | js 'd["token"]')
RO_ID=$(curl -fsS "$B/api/collections/users/records?filter=(email='cmx@cmx.lab')" -H "Authorization: $ST" | js '(d["items"] or [{"id":""}])[0]["id"]')
if [[ -z "$RO_ID" ]]; then
  RO_ID=$(curl -fsS -X POST "$B/api/collections/users/records" -H "Authorization: $ST" -H 'Content-Type: application/json' \
    -d "{\"email\":\"cmx@cmx.lab\",\"password\":\"$LAB_BESZEL_READONLY_PASSWORD\",\"passwordConfirm\":\"$LAB_BESZEL_READONLY_PASSWORD\",\"role\":\"readonly\",\"verified\":true}" | js 'd["id"]')
fi
KEY=$(curl -fsS "$B/api/beszel/getkey" -H "Authorization: $UT" | js 'd["key"]')
set_env LAB_BESZEL_AGENT_KEY "\"$KEY\""
dc up -d beszel-agent
N=$(curl -fsS "$B/api/collections/systems/records?filter=(host='beszel-agent')" -H "Authorization: $ST" | js 'd["totalItems"]')
if [[ "$N" == "0" ]]; then
  curl -fsS -o /dev/null -X POST "$B/api/collections/systems/records" -H "Authorization: $ST" -H 'Content-Type: application/json' \
    -d "{\"name\":\"cmx-lab\",\"host\":\"beszel-agent\",\"port\":\"45876\",\"users\":[\"$ADMIN_ID\",\"$RO_ID\"]}"
fi
set_env CMX_BESZEL_URL http://beszel:8090
set_env CMX_BESZEL_EMAIL cmx@cmx.lab
set_env CMX_BESZEL_PASSWORD "$LAB_BESZEL_READONLY_PASSWORD"
echo "✓ Beszel: System „cmx-lab“ (Host beszel-agent), Lesebenutzer cmx@cmx.lab"

# 4) Stalwart: Domain cmx.lab und Konto reinhard@cmx.lab (Kalender, Adressbuch, Mail)
echo "== Stalwart einrichten =="
# Stalwart über einen Hilfscontainer im internen Netz ansprechen (OrbStack-Domain leitet bei Stalwart nicht weiter)
ic() { docker run --rm --network cmx-one_internal curlimages/curl "$@"; }
S=http://stalwart:8080
for i in $(seq 1 60); do ic -fsS -o /dev/null "$S/login" 2>/dev/null && break; sleep 2; done
SA=$(dc logs stalwart 2>/dev/null | sed -n "s/.*administrator account is 'admin' with password '\([^']*\)'.*/\1/p" | tail -1)
if [[ -n "$SA" ]]; then
  grep -q '^LAB_STALWART_ADMIN=' $SEC || echo "LAB_STALWART_ADMIN=$SA" >> $SEC
else SA="${LAB_STALWART_ADMIN:-}"; fi
if [[ -z "$SA" ]]; then echo "✗ Stalwart-Administratorpasswort nicht gefunden" >&2; else
  ic -sS -o /dev/null -u "admin:$SA" -X POST "$S/api/principal" -H 'Content-Type: application/json' -d '{"type":"domain","name":"cmx.lab"}' || true
  ic -sS -o /dev/null -u "admin:$SA" -X POST "$S/api/principal" -H 'Content-Type: application/json' \
    -d "{\"type\":\"individual\",\"name\":\"reinhard\",\"secrets\":[\"$LAB_MAIL_PASSWORD\"],\"emails\":[\"reinhard@cmx.lab\"],\"roles\":[\"user\"],\"description\":\"Testlabor\"}" || true
  if ic -fsS -o /dev/null -u "admin:$SA" "$S/api/principal/reinhard"; then echo "✓ Stalwart: Konto reinhard@cmx.lab"; else echo "✗ Stalwart: Konto nicht angelegt"; fi
fi

# 5) S3 (SeaweedFS): Bucket für Kopia
echo "== S3 einrichten =="
dc exec -T s3 sh -c 'echo "s3.bucket.create -name cmx-backup" | weed shell -master=127.0.0.1:9333' >/dev/null 2>&1 || true
if dc exec -T s3 sh -c 'echo "s3.bucket.list" | weed shell -master=127.0.0.1:9333' 2>/dev/null | grep -q cmx-backup; then echo "✓ Bucket cmx-backup (S3 intern: http://s3:8333)"; else echo "✗ Bucket fehlt"; fi

# 6) Testdaten in CMX: Server und Instanz „Testlabor“ (für die Zuordnung von Beszel und Uptime Kuma)
echo "== CMX-Testdaten =="
dc exec -T db psql -q -U cmx -d cmx -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO server (id, name, status, hostname, notes)
  SELECT gen_random_uuid(), 'Testlabor', 'unknown', 'beszel-agent', 'Testlabor (deploy/lab) – darf gelöscht werden'
  WHERE NOT EXISTS (SELECT 1 FROM server WHERE hostname = 'beszel-agent' AND deleted_at IS NULL);
INSERT INTO instance (id, name, status, server_id, domain, notes)
  SELECT gen_random_uuid(), 'Testlabor CMX One', 'unknown', (SELECT id FROM server WHERE hostname = 'beszel-agent' AND deleted_at IS NULL LIMIT 1), 'one.cmx.local', 'Testlabor (deploy/lab) – darf gelöscht werden'
  WHERE NOT EXISTS (SELECT 1 FROM instance WHERE domain = 'one.cmx.local' AND deleted_at IS NULL);
SQL
echo "✓ Server „Testlabor“ (beszel-agent) und Instanz one.cmx.local"

# 7) Uptime Kuma: Administrator, Monitor für one.cmx.local, API-Schlüssel (über die Socket-Schnittstelle im Container)
echo "== Uptime Kuma einrichten =="
if ! grep -q '^CMX_UPTIME_KUMA_API_KEY=uk' .env; then
  KK=$(dc exec -T -e P="$LAB_KUMA_PASSWORD" uptime-kuma node -e '
const io = require("socket.io-client"); const s = io("http://127.0.0.1:3001", { transports: ["websocket"] });
const emit = (...a) => new Promise(r => s.emit(...a, r)); const fail = m => { console.error(m); process.exit(1); };
s.on("connect", async () => {
  await emit("setup", "admin", process.env.P);
  const l = await emit("login", { username: "admin", password: process.env.P, token: "" }); if (!l.ok) fail("login " + l.msg);
  const a = await emit("add", { type: "http", name: "Testlabor CMX One", url: "http://web/api/v1/health", method: "GET", interval: 60, retryInterval: 60, resendInterval: 0, maxretries: 0, timeout: 48, accepted_statuscodes: ["200-299"], notificationIDList: {}, ignoreTls: false, upsideDown: false, maxredirects: 10, expiryNotification: false, dns_resolve_type: "A", dns_resolve_server: "1.1.1.1", kafkaProducerBrokers: [], kafkaProducerSaslOptions: { mechanism: "None" }, kafkaProducerSsl: false, kafkaProducerAllowAutoTopicCreation: false, httpBodyEncoding: "json" }); if (!a.ok) fail("add " + a.msg);
  const k = await emit("addAPIKey", { name: "cmx-one", expires: null, active: true }); if (!k.ok) fail("key " + k.msg);
  console.log(k.key); process.exit(0);
});
setTimeout(() => fail("timeout"), 20000);' | tail -1)
  if [[ "$KK" == uk* ]]; then set_env CMX_UPTIME_KUMA_URL http://uptime-kuma:3001; set_env CMX_UPTIME_KUMA_API_KEY "$KK"; echo "✓ Uptime Kuma: Monitor und API-Schlüssel"; else echo "✗ Uptime Kuma nicht eingerichtet"; fi
else echo "✓ Uptime Kuma schon eingerichtet"; fi

# 8) ScreenTinker: erstes Konto (wird Plattform-Administrator) und Token Stufe „write“
echo "== ScreenTinker einrichten =="
if ! grep -q '^CMX_SCREENTINKER_TOKEN=st_' .env; then
  T=http://screentinker:3001/api
  J=$(ic -sS -X POST "$T/auth/register" -H 'Content-Type: application/json' -d "{\"email\":\"admin@cmx.lab\",\"password\":\"$LAB_ST_PASSWORD\",\"name\":\"CMX Testlabor\"}" | js 'd.get("token","")')
  [[ -n "$J" ]] || J=$(ic -sS -X POST "$T/auth/login" -H 'Content-Type: application/json' -d "{\"email\":\"admin@cmx.lab\",\"password\":\"$LAB_ST_PASSWORD\"}" | js 'd.get("token","")')
  TK=$(ic -sS -X POST "$T/tokens" -H "Authorization: Bearer $J" -H 'Content-Type: application/json' -d '{"name":"cmx-one","scope":"write"}' | js 'd.get("token","")')
  if [[ "$TK" == st_* ]]; then set_env CMX_SCREENTINKER_URL http://screentinker:3001; set_env CMX_SCREENTINKER_TOKEN "$TK"; set_env CMX_SCREENTINKER_PUBLIC_URL https://display.cmx.local; echo "✓ ScreenTinker: Token (write)"
  else echo "✗ ScreenTinker-Token nicht erstellt"; fi
else echo "✓ ScreenTinker schon eingerichtet"; fi

echo "== App mit den Anbindungen neu starten =="
./cmx.sh up
./cmx.sh status
echo "✓ Labor bereit."
