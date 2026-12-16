#!/usr/bin/env bash
# Wazuh-Agent auf dem eigenen Server (Paket aus dem offiziellen Repository, Version passend zum Manager, gehalten).
set -uo pipefail
V=4.14.11-1; S=secrets/wazuh
. services/lib.sh
# Gruppe <Domain> (wie in Uptime Kuma und PatchMon): eigener Agent in der Wazuh-Gruppe mit dem Namen der Basisdomain. Läuft am Ende (auch wenn der Agent schon lief).
wz_group() {
  G="$(sed -n 's/^CMX_BASE_DOMAIN=//p' .env | tail -1)"; M=cmx-one-wazuh-manager-1
  if [[ -n "$G" ]]; then
    docker exec "$M" /var/ossec/bin/agent_groups -a -g "$G" -q >/dev/null 2>&1   # schon vorhanden = Fehler, egal
    AGID=""; for i in $(seq 1 12); do
      AGID=$(docker exec "$M" /var/ossec/bin/manage_agents -l 2>/dev/null | sed -n "s/^ *ID: \([0-9]*\), Name: $(hostname -f | sed 's/[.]/\\./g'),.*/\1/p" | head -1)
      [[ -n "$AGID" ]] && break; sleep 5
    done
    if [[ -n "$AGID" ]]; then
      docker exec "$M" /var/ossec/bin/agent_groups -a -i "$AGID" -g "$G" -q >/dev/null 2>&1   # schon drin = Fehler, egal
      echo "✓ Wazuh: eigener Agent (ID $AGID) in Gruppe $G"
    else echo "✗ Wazuh: eigener Agent nicht gefunden – Gruppe $G nicht zugeordnet"; fi
  fi
}
trap wz_group EXIT
if dpkg -s wazuh-agent >/dev/null 2>&1 && systemctl is-active --quiet wazuh-agent; then echo "✓ Wazuh: Agent läuft schon"; exit 0; fi
# Reste einer früheren Installation (andere Version oder ohne Dateien) zuerst entfernen
if dpkg -s wazuh-agent >/dev/null 2>&1; then
  iv=$(dpkg-query -W -f='${Version}' wazuh-agent)
  if [[ "$iv" != "$V" || ! -x /var/ossec/bin/wazuh-control ]]; then
    apt-mark unhold wazuh-agent >/dev/null; systemctl stop wazuh-agent 2>/dev/null
    if ! DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq wazuh-agent >/dev/null 2>&1; then
      # Paketskripte einer kaputten Installation scheitern ohne /var/ossec – dann ohne sie entfernen
      rm -f /var/lib/dpkg/info/wazuh-agent.{prerm,postrm}
      dpkg --purge --force-all wazuh-agent >/dev/null 2>&1
    fi
    dpkg -s wazuh-agent >/dev/null 2>&1 && { echo "✗ Wazuh: altes Agent-Paket lässt sich nicht entfernen"; exit 0; }
    rm -rf /var/ossec
  fi
fi
# Manager nimmt Agenten an (Port 1515); Wazuh braucht beim ersten Start länger (CMX_WAIT_TIMEOUT_WAZUH)
wait_for wazuh-manager "$WAIT_WAZUH" bash -c '(exec 3<>/dev/tcp/127.0.0.1/1515)' || exit 1
if ! dpkg -s wazuh-agent >/dev/null 2>&1; then
  # Schlüssel immer frisch holen (Wazuh hat ihn gewechselt) und die Quelle immer mit genau diesem Schlüssel eintragen;
  # ein älterer Eintrag ohne bzw. mit anderem signed-by liess apt die Signatur nicht prüfen (NO_PUBKEY)
  # wie die offizielle Wazuh-Anleitung: Schlüssel in einen eigenen Schlüsselbund importieren (nicht nur dearmor)
  rm -f /usr/share/keyrings/wazuh.gpg
  curl -fsSL https://packages.wazuh.com/key/GPG-KEY-WAZUH | gpg --batch --no-default-keyring --keyring gnupg-ring:/usr/share/keyrings/wazuh.gpg --import >/dev/null 2>&1 \
    || { echo "✗ Wazuh: Signaturschlüssel nicht ladbar"; exit 0; }
  chmod 644 /usr/share/keyrings/wazuh.gpg
  grep -rls packages.wazuh.com /etc/apt/sources.list.d/ 2>/dev/null | xargs -r rm -f
  echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/4.x/apt/ stable main" > /etc/apt/sources.list.d/wazuh.list
  apt-get update -qq >/dev/null 2>&1 || { echo "✗ Wazuh: Paketquelle nicht lesbar (apt-get update)"; exit 0; }
  WAZUH_MANAGER=127.0.0.1 WAZUH_REGISTRATION_PASSWORD="$(cat $S/authd.pass)" WAZUH_AGENT_NAME="$(hostname -f)" \
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "wazuh-agent=$V" >/dev/null || { echo "✗ Wazuh: Agent-Paket nicht installiert"; exit 0; }
  apt-mark hold wazuh-agent >/dev/null
fi
systemctl daemon-reload; systemctl enable --now wazuh-agent >/dev/null 2>&1
sleep 15
systemctl is-active --quiet wazuh-agent && echo "✓ Wazuh: Agent auf $(hostname -f) läuft" || echo "✗ Wazuh: Agent startet nicht (journalctl -u wazuh-agent)"

