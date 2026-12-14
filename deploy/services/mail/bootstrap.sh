#!/usr/bin/env bash
# Stalwart nach dem Start: Administratorpasswort sichern, Hostname und Zertifikat von Caddy setzen, neu laden.
# Danach: Basisdomain der Installation (CMX_BASE_DOMAIN) mit DKIM, erstes Postfach für den Pocket-ID-Administrator
# (<Name vor dem @ der Admin-E-Mail>@<Basisdomain>, dazu postmaster@ und abuse@) und die nötigen DNS-Einträge.
set -uo pipefail
. ./.env
S=http://stalwart:8080; F=secrets/stalwart_admin_password
ic() { docker run --rm -i --network cmx-one_internal curlimages/curl:8.11.1 "$@" </dev/null; }
for i in $(seq 1 60); do ic -fsS -o /dev/null "$S/" 2>/dev/null && break; sleep 2; done
if [[ ! -s $F ]]; then
  SA=$(docker logs cmx-one-stalwart-1 2>&1 | sed -n "s/.*administrator account is 'admin' with password '\([^']*\)'.*/\1/p" | tail -1)
  [[ -n "$SA" ]] || { echo "✗ Stalwart: Administratorpasswort nicht im Protokoll"; exit 0; }
  (umask 077; printf '%s' "$SA" > $F)
fi
A="admin:$(cat $F)"
# Stalwart antwortet auch bei fehlenden Einträgen mit HTTP 200 ({"error":"notFound"}) – daher den Inhalt prüfen
exists() { [[ "$(ic -s -u "$A" "$S/api/principal/$1")" == *'"data":{'* ]]; }
# Zertifikat, das Caddy für mail.<Domain> geholt hat (erster Aufruf der Seite stösst es an)
curl -s -o /dev/null --max-time 20 "https://${CMX_MAIL_HOST}/" || true
for i in $(seq 1 30); do
  C=$(docker exec cmx-one-web-1 sh -c "find /data/caddy/certificates -name '${CMX_MAIL_HOST}.crt' | head -1" 2>/dev/null); [[ -n "$C" ]] && break; sleep 4
done
[[ -n "$C" ]] || { echo "✗ Stalwart: kein Caddy-Zertifikat für ${CMX_MAIL_HOST}"; exit 0; }
C=${C#/data}; K=${C%.crt}.key
body=$(python3 -c 'import json,sys;h,c,k=sys.argv[1:];print(json.dumps([{"type":"insert","prefix":None,"assert_empty":False,"values":[
 ["server.hostname",h],["lookup.default.hostname",h],
 ["certificate.caddy.cert","%{file:"+c+"}%"],["certificate.caddy.private-key","%{file:"+k+"}%"],["certificate.caddy.default","true"]]}]))' \
 "$CMX_MAIL_HOST" "/caddy$C" "/caddy$K")
r=$(ic -s -u "$A" -X POST "$S/api/settings" -H 'Content-Type: application/json' -d "$body")
[[ "$r" == *error* ]] && { echo "✗ Stalwart: Einstellungen abgelehnt: ${r:0:200}"; exit 0; }
docker restart cmx-one-stalwart-1 >/dev/null
for i in $(seq 1 60); do ic -fsS -o /dev/null "$S/" 2>/dev/null && break; sleep 2; done
# Caddy erneuert das Zertifikat alle ~60 Tage; Stalwart liest es beim wöchentlichen Neustart neu ein
echo "17 4 * * 1 root docker restart cmx-one-stalwart-1 >/dev/null 2>&1" > /etc/cron.d/cmx-stalwart-cert
echo "✓ Stalwart: ${CMX_MAIL_HOST} mit Zertifikat von Caddy, Administrator in $F"

# ---- Basisdomain, DKIM, erstes Postfach
D="${CMX_BASE_DOMAIN:?}"
if ! exists "$D"; then
  ic -s -o /dev/null -u "$A" -X POST "$S/api/principal" -H 'Content-Type: application/json' -d "{\"type\":\"domain\",\"name\":\"$D\",\"description\":\"CMX One\"}"
fi
# DKIM-Schlüssel (Ed25519 und RSA), falls noch keiner in den DNS-Vorgaben der Domain auftaucht
dk=$(ic -s -u "$A" "$S/api/dns/records/$D")
for alg in Ed25519 Rsa; do
  k=$([[ $alg == Rsa ]] && echo "k=rsa" || echo "k=ed25519")
  [[ "$dk" == *"$k"* ]] || ic -s -o /dev/null -u "$A" -X POST "$S/api/dkim" -H 'Content-Type: application/json' -d "{\"id\":null,\"algorithm\":\"$alg\",\"domain\":\"$D\",\"selector\":null}"
done
exists "$D" && echo "✓ Stalwart: Domain $D mit DKIM" || echo "✗ Stalwart: Domain $D nicht angelegt"
if [[ -n "${CMX_ADMIN_EMAIL:-}" ]]; then
  U=$(printf '%s' "${CMX_ADMIN_EMAIL%%@*}" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9._-'); PF="secrets/stalwart_mail_${U}_password"
  new=0; [[ -s $PF ]] || { (umask 077; openssl rand -base64 24 | tr -d '/+=' | head -c 28 > $PF); new=1; }
  if [[ -n "$U" ]] && ! exists "$U"; then
    body=$(python3 -c 'import json,sys;u,d,p=sys.argv[1:];print(json.dumps({"type":"individual","name":u,"secrets":[p],"emails":[f"{u}@{d}",f"postmaster@{d}",f"abuse@{d}"],"roles":["user"],"description":"CMX Administrator"}))' "$U" "$D" "$(cat $PF)")
    ic -s -o /dev/null -u "$A" -X POST "$S/api/principal" -H 'Content-Type: application/json' -d "$body"
  elif [[ $new == 1 ]]; then
    # Konto besteht, Passwortdatei fehlt: Passwort neu setzen, damit es auf dem Server nachlesbar ist
    body=$(python3 -c 'import json,sys;print(json.dumps([{"action":"set","field":"secrets","value":[sys.argv[1]]}]))' "$(cat $PF)")
    ic -s -o /dev/null -u "$A" -X PATCH "$S/api/principal/$U" -H 'Content-Type: application/json' -d "$body"
  fi
  exists "$U" && echo "✓ Stalwart: Postfach $U@$D (auch postmaster@, abuse@), Passwort in $PF" || echo "✗ Stalwart: Postfach $U@$D nicht angelegt"
fi
# Systemkonto cmx@<Domain> für Benachrichtigungen (Installationsübersicht, später Warnungen)
CF=secrets/stalwart_cmx_password
[[ -s $CF ]] || (umask 077; openssl rand -base64 24 | tr -d '/+=' | head -c 28 > $CF)
if ! exists cmx; then
  body=$(python3 -c 'import json,sys;d,p=sys.argv[1:];print(json.dumps({"type":"individual","name":"cmx","secrets":[p],"emails":[f"cmx@{d}"],"roles":["user"],"description":"CMX One Systemkonto"}))' "$D" "$(cat $CF)")
  ic -s -o /dev/null -u "$A" -X POST "$S/api/principal" -H 'Content-Type: application/json' -d "$body"
fi
exists cmx && echo "✓ Stalwart: Systemkonto cmx@$D" || echo "✗ Stalwart: Systemkonto cmx@$D nicht angelegt"
# DNS-Einträge, die Stalwart für die Domain erwartet (MX, SPF, DKIM, DMARC, SRV …) – zum Eintragen beim DNS-Anbieter
ic -s -u "$A" "$S/api/dns/records/$D" | python3 -c '
import json,sys
try: recs=json.load(sys.stdin).get("data",[])
except Exception: recs=[]
for r in recs: print("{:6} {}  {}".format(r.get("type",""), r.get("name",""), r.get("content","")))' > "secrets/mail-dns-$D.txt"
[[ -s "secrets/mail-dns-$D.txt" ]] && echo "✓ Stalwart: DNS-Einträge für $D in secrets/mail-dns-$D.txt" || echo "✗ Stalwart: DNS-Einträge nicht abrufbar"
