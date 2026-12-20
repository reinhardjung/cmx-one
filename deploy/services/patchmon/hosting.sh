#!/usr/bin/env bash
# PatchMon für Hosting-Server (20.12.2026): Sie melden sich beim „Server vorbereiten“ selbst mit dem Auto-Enrollment-
# Token des CMX-Servers an (secrets/patchmon_enroll, von services/patchmon/bootstrap.sh angelegt) und installieren den
# Agent mit ihren eigenen Zugangsdaten. Hier nur Schlüssel und Secret als Docker-Secrets für die App bereitstellen.
# Wiederholbar; läuft bei services/setup.sh, deploy/cmx.sh up und nach einem Update (deploy/cmx.sh hosting-agents).
# Rückgabe: 0 = unverändert, 10 = neu geschrieben (App neu starten), sonst Fehler.
set -uo pipefail
K=$(sed -n 1p secrets/patchmon_enroll 2>/dev/null); S=$(sed -n 2p secrets/patchmon_enroll 2>/dev/null)
[[ "$K" =~ ^[A-Za-z0-9_-]{8,200}$ && "$S" =~ ^[A-Za-z0-9_-]{8,500}$ ]] || { echo "✗ PatchMon: kein Enrollment-Token (sudo services/setup.sh)"; exit 1; }
rc=0
put() { [[ "$(cat "secrets/$1" 2>/dev/null)" == "$2" ]] && return 0; (umask 077; printf '%s' "$2" > "secrets/$1"); chmod 644 "secrets/$1"; rc=10; }
put patchmon_hosting_enroll_key "$K"
put patchmon_hosting_enroll_secret "$S"
echo "✓ PatchMon: Anmeldung für Hosting-Server bereit (Auto-Enrollment)"
exit $rc
