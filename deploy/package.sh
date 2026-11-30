#!/usr/bin/env bash
# Auslieferungspaket aus dem eingecheckten Stand (git archive) + VERSION – ohne Secrets, ohne Arbeitsdateien.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -z "$(git status --porcelain)" ]] || { echo "Arbeitskopie nicht sauber – zuerst committen." >&2; exit 1; }
rev="$(git rev-parse --short HEAD)"
mkdir -p var
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
git archive --format=tar HEAD | tar -C "$tmp" -xf -
echo "$rev" > "$tmp/VERSION"
out="var/cmx-one-next-$rev.tar.gz"
tar -C "$tmp" -czf "$out" .
echo "$out ($(du -h "$out" | cut -f1))"
