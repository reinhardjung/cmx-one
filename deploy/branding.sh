#!/usr/bin/env bash
# Anmeldebild für Pocket ID erzeugen: Bahnhof 2 s unbeleuchtet, dann kurzes Überblenden, beleuchtet bleibt stehen.
# Ergebnis: assets/branding/pocket-id/anmeldung.png (animiertes PNG, läuft einmal). Benötigt ffmpeg und python3.
# Aufruf: deploy/branding.sh [aus.png an.png ziel.png]
#
# 1. Deckungsgleich: das unbeleuchtete Bild wird so skaliert und verschoben, dass sich die Umrisse beider Bilder
#    bestmöglich decken (deploy/branding-align.py) – sonst „springt“ das Gebäude beim Überblenden.
# 2. Passt immer ganz hinein: Pocket ID füllt seine Bildfläche mit object-fit: cover (Seitenverhältnis je nach Fenster
#    etwa 0,42 hochkant bis 1,19 breit). Der Bahnhof steht darum mittig auf einer hohen, transparenten Fläche
#    (CMX_LOGIN_IMAGE_ASPECT, Standard 0,42) und belegt CMX_LOGIN_IMAGE_FILL (Standard 88 %) der Breite – abgeschnitten
#    wird nur leerer Rand, nie das Gebäude.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
aus="${1:-$root/assets/branding/pocket-id/bahnhof-aus.png}"
an="${2:-$root/assets/branding/pocket-id/bahnhof-an.png}"
out="${3:-$root/assets/branding/pocket-id/anmeldung.png}"
width="${CMX_LOGIN_IMAGE_WIDTH:-1000}"
aspect="${CMX_LOGIN_IMAGE_ASPECT:-0.42}"
fill="${CMX_LOGIN_IMAGE_FILL:-0.88}"
command -v ffmpeg >/dev/null || { echo "ffmpeg fehlt" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 fehlt" >&2; exit 1; }
[[ -s "$aus" && -s "$an" ]] || { echo "Bilder fehlen: $aus / $an" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
align="$root/deploy/branding-align.py"

# 1. unbeleuchtetes Bild auf das beleuchtete ausrichten (gleiche Bildgrösse)
read -r sx sy dx dy iou < <(python3 "$align" "$an" "$aus")
IFS=, read -r aw ah < <(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "$an")
IFS=, read -r uw uh < <(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "$aus")
nw=$(awk "BEGIN { printf \"%d\", $uw * $sx + 0.5 }")
nh=$(awk "BEGIN { printf \"%d\", $uh * $sy + 0.5 }")
echo "Ausrichtung: Skalierung ${sx}×${sy}, Verschiebung ${dx}/${dy}, Deckung ${iou}"
ffmpeg -v error -y -f lavfi -i "color=c=black@0:s=${aw}x${ah},format=rgba" -i "$aus" \
  -filter_complex "[1]format=rgba,scale=${nw}:${nh}:flags=lanczos[s];[0][s]overlay=${dx}:${dy}:format=auto" -frames:v 1 "$tmp/aus.png"
cp "$an" "$tmp/an.png"

# 2. gemeinsamer Ausschnitt beider Bilder, mittig auf die hohe transparente Fläche
read -r bx by bw bh < <(python3 "$align" --bbox "$tmp/an.png" "$tmp/aus.png")
height=$(awk "BEGIN { h = int($width / $aspect + 0.5); print h + h % 2 }")
inner=$(awk "BEGIN { w = int($width * $fill + 0.5); print w - w % 2 }")
place="crop=${bw}:${bh}:${bx}:${by},scale=${inner}:-2:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black@0,format=rgba"
ffmpeg -v error -y -i "$tmp/aus.png" -vf "$place" "$tmp/f0.png"
ffmpeg -v error -y -i "$tmp/an.png" -vf "$place" "$tmp/f9.png"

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
echo "Erzeugt: $out (${width}×${height}, $(du -h "$out" | cut -f1))"
