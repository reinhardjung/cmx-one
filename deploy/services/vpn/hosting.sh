#!/usr/bin/env bash
# NetBird für Hosting-Server (20.12.2026): „Server vorbereiten“ installiert dort den NetBird-Client und meldet ihn mit
# dem Einrichtungsschlüssel der Hosting-Server an (Gruppe CMX-Hosting: erreichbar nur von Administratoren und vom
# CMX-Server). Hier nur den Schlüssel als Docker-Secret für die App bereitstellen. Wiederholbar; läuft bei
# services/setup.sh, cmx.sh up und nach einem Update (cmx.sh hosting-agents).
# Rückgabe: 0 = unverändert, 10 = neu geschrieben (App neu starten), sonst Fehler.
set -uo pipefail
src=secrets/netbird_hosting_setup_key
[[ -z "$(sed -n 's/^CMX_VPN_SERVER=//p' .env | tail -1 | tr -d '"')" ]] || src=secrets/netbird_gemeinsam_hosting_key   # gemeinsames VPN (Regel 181)
K="$(tr -d '\n' < $src 2>/dev/null)"
[[ "$K" =~ ^[A-Za-z0-9-]{20,80}$ ]] || { echo "✗ NetBird: kein Einrichtungsschlüssel für Hosting-Server (sudo services/setup.sh)"; exit 1; }
[[ "$(cat secrets/netbird_hosting_key 2>/dev/null)" == "$K" ]] && { echo "✓ NetBird: Anmeldung für Hosting-Server bereit"; exit 0; }
(umask 077; printf '%s' "$K" > secrets/netbird_hosting_key); chmod 644 secrets/netbird_hosting_key
echo "✓ NetBird: Anmeldung für Hosting-Server bereit (Einrichtungsschlüssel)"
exit 10
