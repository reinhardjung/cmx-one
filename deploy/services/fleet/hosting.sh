#!/usr/bin/env bash
# FleetDM für andere Server (24.12.2026, Regel 131): Ihr Agent (fleetd) meldet sich mit dem Enroll-Secret an, das
# services/fleet/bootstrap.sh in secrets/fleet_enroll_secret ablegt. Hier nur als Docker-Secret für die App bereitstellen.
# Wiederholbar; läuft bei services/setup.sh, deploy/cmx.sh up und nach einem Update (deploy/cmx.sh hosting-agents).
# Rückgabe: 0 = unverändert, 10 = neu geschrieben (App neu starten), sonst Fehler.
set -uo pipefail
S=$(cat secrets/fleet_enroll_secret 2>/dev/null)
[[ "$S" =~ ^[A-Za-z0-9+/=_-]{16,255}$ ]] || { echo "✗ FleetDM: kein Enroll-Secret (sudo services/setup.sh)"; exit 1; }
rc=0
if [[ "$(cat secrets/fleet_hosting_enroll_secret 2>/dev/null)" != "$S" ]]; then
  # überschreiben statt ersetzen: Docker hängt die Datei selbst ein (gleicher Inode)
  (umask 077; printf '%s' "$S" > secrets/fleet_hosting_enroll_secret); chmod 644 secrets/fleet_hosting_enroll_secret; rc=10
fi
echo "✓ FleetDM: Anmeldung für andere Server bereit (Enroll-Secret)"
exit $rc
