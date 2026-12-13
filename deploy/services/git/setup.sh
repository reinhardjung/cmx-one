#!/usr/bin/env bash
# Forgejo für das Modul „Websites“ einrichten (wiederholbar). Aufruf als root aus deploy/: services/git/setup.sh
# (läuft auch automatisch aus services/setup.sh, wenn „git“ in CMX_SERVICES steht).
# - Administrator cmx-admin (Passwort nur in secrets/forgejo_admin_password, kommt in die Installationsnotizen)
# - Tokens für CMX (Organisationen/Repos/Actions), Hosting-Server (read:package) und CI-Upload (write:package)
# - Vorlage cmx/astro-starter aus services/git/astro-starter (bei Änderungen neu hochgeladen)
# - Runner (Dienst „gitrunner“) nur für die Organisation cmx-websites registrieren: Kunden-Repos bekommen keine Builds
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
. ./.env
BASE="${CMX_BASE_DOMAIN:?CMX_BASE_DOMAIN fehlt in deploy/.env}"
set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi; }
ok() { echo "✓ $*"; }
rnd() { openssl rand -hex "${1:-24}"; }

set_env CMX_GIT_HOST "${CMX_GIT_HOST:-git.$BASE}"
. ./.env
for f in forgejo_token forgejo_deploy_token forgejo_package_token; do [[ -e secrets/$f ]] || : > secrets/$f; done

./cmx.sh compose up -d --wait forgejo >/dev/null
fx() { ./cmx.sh compose exec -T -u git forgejo forgejo "$@"; }

ADMIN=cmx-admin
if ! fx admin user list --admin 2>/dev/null | awk 'NR>1 {print $2}' | grep -qx "$ADMIN"; then
  pw="$(rnd 20)"
  fx admin user create --admin --username "$ADMIN" --email "git@$BASE" --password "$pw" --must-change-password=false >/dev/null
  printf '%s\n' "$pw" > secrets/forgejo_admin_password
  ok "Forgejo: Administrator $ADMIN angelegt (Passwort in secrets/forgejo_admin_password)"
fi

token() { # <Zweck> <Rechte> <Datei>
  [[ -s "secrets/$3" ]] && return 0
  fx admin user generate-access-token --username "$ADMIN" --token-name "$1-$(date +%Y%m%d%H%M%S)" --scopes "$2" --raw | tr -d '\r\n' > "secrets/$3.neu"
  [[ -s "secrets/$3.neu" ]] || { echo "✗ Forgejo: Token $1 nicht erzeugt"; exit 1; }
  mv "secrets/$3.neu" "secrets/$3"; chmod 644 "secrets/$3"
  ok "Forgejo: Token $1 ($2)"
}
token cmx-one "write:organization,write:repository,write:user,read:package" forgejo_token
token cmx-hosting "read:package" forgejo_deploy_token
token cmx-ci "write:package" forgejo_package_token

ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$(./cmx.sh compose ps -q forgejo)" | awk '{print $1}')"
python3 services/git/forgejo-setup.py --api "http://$ip:3000/api/v1" --token-file secrets/forgejo_token --admin "$ADMIN" --starter services/git/astro-starter
ok "Forgejo: Vorlage cmx/astro-starter aktuell"

if [[ " ${CMX_SERVICES:-} " == *" gitrunner "* ]]; then
  ./cmx.sh compose up -d gitrunner-dind >/dev/null
  ./cmx.sh compose run --rm --no-deps --user 0 --entrypoint sh gitrunner -c 'chown -R 1000:1000 /data' >/dev/null
  if ! ./cmx.sh compose run --rm --no-deps --entrypoint sh gitrunner -c 'test -s /data/.runner'; then
    rt="$(fx actions generate-runner-token --scope cmx-websites | tr -d '\r\n')"
    ./cmx.sh compose run --rm --no-deps --entrypoint forgejo-runner gitrunner register --no-interactive \
      --instance "https://$CMX_GIT_HOST" --token "$rt" --name "cmx-websites-$(hostname -s)" --labels "docker:docker://node:22-bookworm" --config /data/config.yaml >/dev/null
    ok "Forgejo: Runner registriert"
  fi
  ./cmx.sh compose up -d gitrunner >/dev/null
  ok "Forgejo: Runner läuft"
else
  echo "– Kein Runner (Dienst „gitrunner“ in CMX_SERVICES ergänzen, sonst baut keine Website)"
fi
