#!/usr/bin/env bash
# Newsletter nach dem Start: Listmonk einrichten (services/newsletter/listmonk.py). Aufruf aus deploy/ durch
# services/setup.sh, wiederholbar.
set -uo pipefail
. ./.env
python3 services/newsletter/listmonk.py
