#!/usr/bin/env bash
# Wazuh-Agent 5 auf dem eigenen Server. Wazuh 5 überwacht den Server des Managers nicht mehr selbst (kein Agent 000),
# darum läuft hier ein normaler Agent: Paket aus dem signierten Repository production/5.x, Version passend zum
# Manager und gehalten, Anmeldung mit einem einmaligen Token (Wazuh 5 kennt keine Passwort-Anmeldung mehr).
# Ein Agent 4.x (vor dem Umstieg auf Wazuh 5) wird entfernt und neu angemeldet.
set -uo pipefail
V=5.0.0-1; S=secrets/wazuh5; M=cmx-one-wazuh-manager-1
. services/lib.sh
NAME="$(hostname -f)"
# Wazuh-API im Manager-Container (Port 55000 ist nicht veröffentlicht); Benutzer wazuh, Passwort aus secrets/wazuh5
wapi() {
  local tok
  tok="$(printf 'user = "wazuh:%s"\n' "$(cat $S/api_password)" | docker exec -i "$M" curl -s --cacert /etc/wazuh-manager/certs/root-ca.pem -K - \
    -X POST 'https://localhost:55000/security/user/authenticate?raw=true')" || return 1
  docker exec "$M" curl -s --cacert /etc/wazuh-manager/certs/root-ca.pem -H "Authorization: Bearer $tok" "$@"
}
# Gruppe <Domain> (wie in Uptime Kuma und PatchMon): eigener Agent in der Wazuh-Gruppe mit dem Namen der Basisdomain. Läuft am Ende (auch wenn der Agent schon lief).
wz_group() {
  G="$(sed -n 's/^CMX_BASE_DOMAIN=//p' .env | tail -1)"
  [[ -n "$G" ]] || return 0
  docker exec "$M" /var/wazuh-manager/bin/agent_groups -a -g "$G" -q >/dev/null 2>&1   # schon vorhanden = Fehler, egal
  AGID=""; for i in $(seq 1 12); do
    AGID="$(wapi "https://localhost:55000/agents?name=$NAME&select=id" 2>/dev/null | sed -n 's/.*"id": *"\([0-9]*\)".*/\1/p' | head -1)"
    [[ -n "$AGID" ]] && break; sleep 5
  done
  if [[ -n "$AGID" ]]; then
    docker exec "$M" /var/wazuh-manager/bin/agent_groups -a -i "$AGID" -g "$G" -q >/dev/null 2>&1   # schon drin = Fehler, egal
    echo "✓ Wazuh: eigener Agent (ID $AGID) in Gruppe $G"
  else echo "✗ Wazuh: eigener Agent nicht gefunden – Gruppe $G nicht zugeordnet"; fi
}
trap wz_group EXIT
iv="$(dpkg-query -W -f='${Version}' wazuh-agent 2>/dev/null || true)"
if [[ "$iv" == "$V" ]] && systemctl is-active --quiet wazuh-agent && grep -q '^status=.connected' /var/ossec/var/run/wazuh-agentd.state 2>/dev/null; then
  echo "✓ Wazuh: Agent $V läuft schon"; exit 0
fi
# Reste einer früheren Installation (4.x, andere Version oder ohne Dateien) zuerst entfernen – ein Agent 4.x kennt den
# neuen Manager nicht (andere Schlüssel) und meldet sich mit Token neu an
if [[ -n "$iv" && ( "$iv" != "$V" || ! -x /var/ossec/bin/wazuh-control ) ]]; then
  apt-mark unhold wazuh-agent >/dev/null 2>&1; systemctl stop wazuh-agent 2>/dev/null
  if ! DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq wazuh-agent >/dev/null 2>&1; then
    # Paketskripte einer kaputten Installation scheitern ohne /var/ossec – dann ohne sie entfernen
    rm -f /var/lib/dpkg/info/wazuh-agent.{prerm,postrm}
    dpkg --purge --force-all wazuh-agent >/dev/null 2>&1
  fi
  dpkg -s wazuh-agent >/dev/null 2>&1 && { echo "✗ Wazuh: altes Agent-Paket lässt sich nicht entfernen"; exit 0; }
  rm -rf /var/ossec; iv=""
fi
# Manager nimmt Agenten an (Port 1517); Wazuh braucht beim ersten Start länger (CMX_WAIT_TIMEOUT_WAZUH)
wait_for wazuh-manager "$WAIT_WAZUH" bash -c '(exec 3<>/dev/tcp/127.0.0.1/1517)' || exit 1
if [[ -z "$iv" ]]; then
  # Schlüssel immer frisch holen und die Quelle immer mit genau diesem Schlüssel eintragen (wie die offizielle Anleitung:
  # in einen eigenen Schlüsselbund importieren); Einträge für 4.x werden ersetzt
  rm -f /usr/share/keyrings/wazuh.gpg
  curl -fsSL https://packages.wazuh.com/key/GPG-KEY-WAZUH | gpg --batch --no-default-keyring --keyring gnupg-ring:/usr/share/keyrings/wazuh.gpg --import >/dev/null 2>&1 \
    || { echo "✗ Wazuh: Signaturschlüssel nicht ladbar"; exit 0; }
  chmod 644 /usr/share/keyrings/wazuh.gpg
  grep -rls packages.wazuh.com /etc/apt/sources.list.d/ 2>/dev/null | xargs -r rm -f
  echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/production/5.x/apt/ stable main" > /etc/apt/sources.list.d/wazuh.list
  apt-get update -qq >/dev/null 2>&1 || { echo "✗ Wazuh: Paketquelle nicht lesbar (apt-get update)"; exit 0; }
  # Einmal-Token für genau diesen Agenten (15 Minuten, eine Anmeldung); die Adresse 127.0.0.1 steht im Zertifikat
  TOKEN="$(docker exec "$M" /var/wazuh-manager/bin/wazuh-manager-authd --create-enrollment-token --address 127.0.0.1 \
    --ttl 15m --max-uses 1 --description "CMX eigener Server" 2>/dev/null | tail -1)"
  [[ "$TOKEN" =~ ^[A-Za-z0-9._-]{40,}$ ]] || { echo "✗ Wazuh: Anmeldetoken nicht erzeugt"; exit 0; }
  WAZUH_ENROLLMENT_TOKEN="$TOKEN" WAZUH_AGENT_NAME="$NAME" \
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "wazuh-agent=$V" >/dev/null || { echo "✗ Wazuh: Agent-Paket nicht installiert"; exit 0; }
  apt-mark hold wazuh-agent >/dev/null
fi
systemctl daemon-reload; systemctl enable --now wazuh-agent >/dev/null 2>&1
sleep 15
systemctl is-active --quiet wazuh-agent && echo "✓ Wazuh: Agent $V auf $NAME läuft" || echo "✗ Wazuh: Agent startet nicht (journalctl -u wazuh-agent)"
