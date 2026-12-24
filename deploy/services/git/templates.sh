#!/usr/bin/env bash
# Vorlagen cmx/astro-starter und cmx/wordpress-starter in Forgejo abgleichen (wiederholbar, nur Geändertes).
# Aufruf als root aus deploy/. Läuft aus services/git/setup.sh und bei up/Update (cmx.sh templates_finish), damit neue
# Vorlagen ohne Handbefehl ankommen. Bestehende Website-Repos bleiben unberührt.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ -s secrets/forgejo_token ]] || { echo "✗ Forgejo: secrets/forgejo_token fehlt (zuerst services/git/setup.sh)" >&2; exit 1; }
./cmx.sh compose up -d --wait forgejo >/dev/null
ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$(./cmx.sh compose ps -q forgejo)" | awk '{print $1}')"
python3 services/git/forgejo-setup.py --api "http://$ip:3000/api/v1" --token-file secrets/forgejo_token --admin cmx-admin \
  --template astro-starter=services/git/astro-starter --template wordpress-starter=services/git/wordpress-starter
echo "✓ Forgejo: Vorlagen cmx/astro-starter und cmx/wordpress-starter aktuell"
