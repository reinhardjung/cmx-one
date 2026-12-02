#!/usr/bin/env bash
# Anmeldebild für Pocket ID erzeugen: Bahnhof 2 s unbeleuchtet, dann kurzes Überblenden, beleuchtet bleibt stehen.
# Ergebnis: assets/branding/pocket-id/anmeldung.png (animiertes PNG, läuft einmal). Benötigt ffmpeg.
# Aufruf: deploy/branding.sh [aus.png an.png ziel.png]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
aus="${1:-$root/assets/branding/pocket-id/bahnhof-aus.png}"
an="${2:-$root/assets/branding/pocket-id/bahnhof-an.png}"
out="${3:-$root/assets/branding/pocket-id/anmeldung.png}"
width="${CMX_LOGIN_IMAGE_WIDTH:-800}"
command -v ffmpeg >/dev/null || { echo "ffmpeg fehlt" >&2; exit 1; }
[[ -s "$aus" && -s "$an" ]] || { echo "Bilder fehlen: $aus / $an" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
scale="scale=${width}:-2:flags=lanczos,format=rgba"
ffmpeg -v error -y -i "$aus" -vf "$scale" "$tmp/f0.png"
ffmpeg -v error -y -i "$an" -vf "$scale" "$tmp/f9.png"
# Überblenden in 6 Schritten (je 0.1 s)
steps=6
for i in $(seq 1 $((steps - 1))); do
  op=$(awk "BEGIN { printf \"%.3f\", $i / $steps }")
  ffmpeg -v error -y -i "$tmp/f0.png" -i "$tmp/f9.png" -filter_complex "[1][0]blend=all_expr='A*${op}+B*(1-${op})'" "$tmp/f$i.png"
done
{
  echo "file 'f0.png'"; echo "duration 2"
  for i in $(seq 1 $((steps - 1))); do echo "file 'f$i.png'"; echo "duration 0.1"; done
  echo "file 'f9.png'"; echo "duration 1"
  echo "file 'f9.png'"
} > "$tmp/list.txt"
# gemeinsame Farbpalette (256 Farben inkl. Transparenz) hält die Datei klein
ffmpeg -v error -y -i "$tmp/f0.png" -i "$tmp/f9.png" -filter_complex "[0][1]vstack,palettegen=max_colors=256:reserve_transparent=1:stats_mode=full" "$tmp/pal.png"
# -plays 1: einmal abspielen, danach bleibt das letzte Bild (beleuchtet) stehen
ffmpeg -v error -y -f concat -safe 0 -i "$tmp/list.txt" -i "$tmp/pal.png" -filter_complex "[0][1]paletteuse=dither=sierra2_4a:alpha_threshold=96" -fps_mode vfr -pix_fmt pal8 -plays 1 -f apng "$out"
echo "Erzeugt: $out ($(du -h "$out" | cut -f1))"
