#!/usr/bin/env bash
# Forgejo-Runner für die Website-Builds einrichten (wiederholbar). Aufruf als root aus deploy/: services/gitrunner/setup.sh
# Läuft aus services/git/setup.sh (Neuinstallation, services/setup.sh) und aus cmx.sh up/Update (runner_finish), solange
# der Runner nicht registriert ist. Registriert nur für die Organisation cmx-websites: Kunden-Repos bekommen keine Builds.
# Jeder Fehler wird mit Schritt gemeldet (Rückgabe 1), nichts bricht stumm ab.
set -uo pipefail
cd "$(dirname "$0")/../.."
. ./.env
LABELS="docker:docker://node:22-bookworm"
err() { echo "✗ Forgejo-Runner: $*" >&2; exit 1; }
c() { ./cmx.sh compose "$@"; }
[[ -n "${CMX_GIT_HOST:-}" ]] || err "CMX_GIT_HOST fehlt in deploy/.env (zuerst services/git/setup.sh)"
c up -d gitrunner-dind >/dev/null 2>&1 || err "Container gitrunner-dind startet nicht (./cmx.sh compose logs gitrunner-dind)"
# /data (Volume) gehört dem Runner (uid 1000); die Konfiguration liegt schreibgeschützt in /etc/cmx-runner
c run --rm --no-deps --user 0 --entrypoint sh gitrunner -c 'chown -R 1000:1000 /data' >/dev/null 2>&1 \
  || err "Rechte im Volume gitrunner_data nicht gesetzt (chown /data)"
if c run --rm --no-deps --entrypoint sh gitrunner -c 'test -s /data/.runner' >/dev/null 2>&1; then
  echo "✓ Forgejo-Runner: schon registriert"
else
  c up -d --wait forgejo >/dev/null 2>&1 || err "Forgejo läuft nicht (./cmx.sh compose logs forgejo)"
  rt="$(c exec -T -u git forgejo forgejo actions generate-runner-token --scope cmx-websites 2>/dev/null | tr -d '\r\n')"
  [[ -n "$rt" ]] || err "kein Registrierungs-Token von Forgejo (Organisation cmx-websites vorhanden? services/git/setup.sh)"
  out="$(c run --rm --no-deps --entrypoint forgejo-runner gitrunner register --no-interactive \
    --instance "https://$CMX_GIT_HOST" --token "$rt" --name "cmx-websites-$(hostname -s)" --labels "$LABELS" \
    --config /etc/cmx-runner/config.yaml 2>&1)" || err "Registrierung bei https://$CMX_GIT_HOST fehlgeschlagen: $(tail -n 3 <<<"$out")"
  echo "✓ Forgejo-Runner: registriert (Organisation cmx-websites)"
fi
c up -d --force-recreate gitrunner >/dev/null 2>&1 || err "Container gitrunner startet nicht (./cmx.sh compose logs gitrunner)"
echo "✓ Forgejo-Runner: läuft"
