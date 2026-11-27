#!/usr/bin/env bash
# Isolierte Pocket-ID-Instanz NUR für automatische Tests: gebunden an 127.0.0.1:1412, Name „localhost“
# (WebAuthn verlangt eine Domain), synthetische Benutzer, ohne Volume (jeder Start ist leer).
# Schlüssel werden zufällig erzeugt und nur lokal in var/pocketid-test.env abgelegt (nicht im Repository).
# Getrennt von jeder bestehenden Pocket-ID-Installation; im Betrieb läuft Pocket ID auf dem VPS (Phase 7).
set -euo pipefail
NAME=cmx-pocketid-test
PORT=${CMX_POCKETID_TEST_PORT:-1412}
IMAGE=pocketid/pocket-id:v2.19.1
ENVFILE="$(cd "$(dirname "$0")/.." && pwd)/var/pocketid-test.env"
case "${1:-up}" in
  up)
    if docker ps --format '{{.Names}}' | grep -qx "$NAME"; then echo "$NAME läuft bereits (Port $PORT)"; exit 0; fi
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    mkdir -p "$(dirname "$ENVFILE")"
    ENC=$(openssl rand -base64 32); KEY=$(openssl rand -hex 32)
    umask 077
    printf 'POCKETID_URL=http://localhost:%s\nPOCKETID_API_KEY=%s\n' "$PORT" "$KEY" > "$ENVFILE"
    docker run -d --name "$NAME" -p "127.0.0.1:$PORT:1411" \
      -e APP_URL="http://localhost:$PORT" -e ENCRYPTION_KEY="$ENC" -e STATIC_API_KEY="$KEY" \
      -e ALLOW_INSECURE_CALLBACK_URLS=true -e ANALYTICS_DISABLED=true -e VERSION_CHECK_DISABLED=true -e TZ=Europe/Zurich \
      "$IMAGE" >/dev/null
    for _ in $(seq 1 120); do
      if curl -sf "http://127.0.0.1:$PORT/.well-known/openid-configuration" >/dev/null; then echo "Pocket ID (Test) bereit: http://localhost:$PORT"; exit 0; fi
      if ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then docker logs "$NAME" 2>&1 | tail -5; exit 1; fi
      sleep 0.5
    done
    echo "Pocket ID (Test) nicht bereit"; exit 1
    ;;
  down) docker rm -f "$NAME" >/dev/null 2>&1; rm -f "$ENVFILE"; echo "$NAME entfernt";;
  *) echo "Nutzung: $0 up|down"; exit 1;;
esac
