#!/bin/bash
# Original-UI abschliessen: Referenzbilder (Beleg-/Kontakt-Maske, Inventar) erneuern, dann lokalen Stack mit Sicherung aktualisieren.
cd "$(dirname "$0")" || exit 1
set -e
echo "== 1/3 Visuelle Referenzen erneuern (Beleg-Maske, Kontakt-Maske, Inventar) =="
npx playwright test tests/e2e/visual.spec.ts -g "contact-editor|receipt-editor|inventory" --update-snapshots
echo
echo "== 2/3 Sicherung des lokalen Stacks =="
deploy/cmx.sh backup
echo
echo "== 3/3 Stack auf den aktuellen Stand bringen (Migrationen laufen beim Start) =="
deploy/cmx.sh up
deploy/cmx.sh status
echo
echo "✓ Fertig. Neue Referenzbilder liegen in tests/e2e/__screenshots__ (noch nicht committet)."
read -rp "Fenster mit Enter schliessen … "
