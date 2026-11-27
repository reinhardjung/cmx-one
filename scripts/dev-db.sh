#!/usr/bin/env bash
# Lokale, isolierte PostgreSQL-Instanz für Entwicklung und Tests (nur 127.0.0.1, keine Kundendaten).
# Nutzung: scripts/dev-db.sh up | down | psql
set -euo pipefail
NAME=cmx-pg-dev
PORT=${CMX_DEV_DB_PORT:-55432}
IMAGE=postgres:16
case "${1:-up}" in
  up)
    if docker ps --format '{{.Names}}' | grep -qx "$NAME"; then echo "$NAME läuft bereits (Port $PORT)"; exit 0; fi
    if docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then docker start "$NAME" >/dev/null; else
      docker run -d --name "$NAME" -p "127.0.0.1:$PORT:5432" \
        -e POSTGRES_USER=cmx -e POSTGRES_DB=cmx_dev -e POSTGRES_HOST_AUTH_METHOD=trust \
        -v cmx-pg-dev-data:/var/lib/postgresql/data "$IMAGE" >/dev/null
    fi
    for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -U cmx -q && break; sleep 0.5; done
    echo "PostgreSQL bereit: postgres://cmx@127.0.0.1:$PORT/cmx_dev"
    ;;
  down) docker stop "$NAME" >/dev/null && echo "$NAME gestoppt (Daten bleiben im Volume cmx-pg-dev-data)";;
  psql) docker exec -it "$NAME" psql -U cmx cmx_dev;;
  *) echo "Nutzung: $0 up|down|psql"; exit 1;;
esac
