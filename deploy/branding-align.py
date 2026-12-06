#!/usr/bin/env python3
"""
Zwei freigestellte Bilder (PNG mit Transparenz) deckungsgleich machen: sucht Skalierung (x/y) und Verschiebung, bei
der sich die Umrisse (nicht transparente Pixel) am besten überdecken (Schnitt/Vereinigung, IoU). Ausgabe:
„sx sy dx dy iou“ – das zweite Bild (quelle) auf (Breite·sx, Höhe·sy) skalieren und bei (dx, dy) auf eine Fläche in
der Grösse des ersten Bilds (ziel) legen. Ohne Zusatzbibliotheken; liest die Masken über ffmpeg.

Aufruf: branding-align.py <ziel.png> <quelle.png> [--max-aniso 0.05]
        branding-align.py --bbox <a.png> [<b.png> …]   → gemeinsamer Begrenzungsrahmen „x y breite höhe“
"""
import argparse
import json
import subprocess
import sys

COARSE = 4  # Suche zuerst auf einem Viertel der Auflösung


def size(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', path], capture_output=True, check=True).stdout
    s = json.loads(out)['streams'][0]
    return s['width'], s['height']


def mask(path, w, h):
    """Alpha-Maske in Grösse w×h als Liste von Zeilen-Bitfeldern (Bit i = Spalte i)."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={w}:{h}:flags=area,format=rgba,alphaextract', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], capture_output=True, check=True).stdout
    if len(raw) != w * h:
        sys.exit('Maske nicht lesbar: ' + path)
    rows = []
    for y in range(h):
        line = raw[y * w:(y + 1) * w]
        rows.append(int(''.join('1' if line[x] > 128 else '0' for x in range(w - 1, -1, -1)), 2))
    return rows


def bits_to_list(v, w):
    return [(v >> x) & 1 for x in range(w)]


class Scaled:
    """Quellmaske mit zwischengespeicherten, horizontal skalierten Zeilen (je sx einmal)."""

    def __init__(self, rows, w):
        self.rows = [bits_to_list(r, w) for r in rows]
        self.w = w
        self.cache = {}

    def scaled(self, sx, sy):
        nw = max(1, round(self.w * sx))
        if sx not in self.cache:
            cols = [min(self.w - 1, int(x / sx)) for x in range(nw)]
            self.cache[sx] = [sum(1 << x for x, c in enumerate(cols) if r[c]) for r in self.rows]
        hrows = self.cache[sx]
        nh = max(1, round(len(self.rows) * sy))
        return [hrows[min(len(self.rows) - 1, int(y / sy))] for y in range(nh)], nw


def bbox(rows):
    ys = [y for y, r in enumerate(rows) if r]
    if not ys:
        return None
    xs_min = min((r & -r).bit_length() - 1 for r in rows if r)
    xs_max = max(r.bit_length() - 1 for r in rows if r)
    return xs_min, ys[0], xs_max, ys[-1]


def iou(target, tw, src, dx, dy):
    full = (1 << tw) - 1
    inter = union = 0
    for y, t in enumerate(target):
        sy = y - dy
        s = src[sy] if 0 <= sy < len(src) else 0
        s = (s << dx if dx >= 0 else s >> -dx) & full
        inter += (t & s).bit_count()
        union += (t | s).bit_count()
    # Quellpixel ausserhalb der Zielfläche zählen ebenfalls zur Vereinigung
    return inter / union if union else 0.0


def best_shift(target, tw, src, sw, start, radius):
    best = (-1.0, 0, 0)
    for dy in range(start[1] - radius, start[1] + radius + 1):
        for dx in range(start[0] - radius, start[0] + radius + 1):
            v = iou(target, tw, src, dx, dy)
            if v > best[0]:
                best = (v, dx, dy)
    return best


def centre_shift(tb, sb):
    return round((tb[0] + tb[2]) / 2 - (sb[0] + sb[2]) / 2), round((tb[1] + tb[3]) / 2 - (sb[1] + sb[3]) / 2)


def search(target, tw, src_scaled, sxs, sys_, max_aniso, radius):
    tb = bbox(target)
    best = (-1.0, 1.0, 1.0, 0, 0)
    for sx in sxs:
        for sy in sys_:
            if abs(sx / sy - 1) > max_aniso:
                continue
            rows, sw = src_scaled.scaled(sx, sy)
            sb = bbox(rows)
            v, dx, dy = best_shift(target, tw, rows, sw, centre_shift(tb, sb), radius)
            if v > best[0]:
                best = (v, sx, sy, dx, dy)
    return best


def frange(a, b, step):
    n = int(round((b - a) / step))
    return [round(a + i * step, 4) for i in range(n + 1)]


def union_bbox(paths):
    """Begrenzungsrahmen der nicht transparenten Pixel aller Bilder (gleiche Grösse), volle Auflösung."""
    w, h = size(paths[0])
    rows = [0] * h
    for p in paths:
        if size(p) != (w, h):
            sys.exit('Bilder für --bbox müssen gleich gross sein.')
        for y, r in enumerate(mask(p, w, h)):
            rows[y] |= r
    b = bbox(rows)
    if not b:
        sys.exit('Keine sichtbaren Pixel.')
    x0, y0, x1, y1 = b
    return x0, y0, x1 - x0 + 1, y1 - y0 + 1


def main():
    if len(sys.argv) > 2 and sys.argv[1] == '--bbox':
        print(*union_bbox(sys.argv[2:]))
        return
    ap = argparse.ArgumentParser()
    ap.add_argument('target')
    ap.add_argument('source')
    ap.add_argument('--max-aniso', type=float, default=0.05, help='höchste Abweichung zwischen x- und y-Skalierung (0 = gleichmässig)')
    a = ap.parse_args()
    tw, th = size(a.target)
    sw, sh = size(a.source)
    # grob: Viertelauflösung
    cw, ch = tw // COARSE, th // COARSE
    target = mask(a.target, cw, ch)
    src = Scaled(mask(a.source, max(1, sw // COARSE), max(1, sh // COARSE)), max(1, sw // COARSE))
    base_x, base_y = tw / sw, th / sh
    v, sx, sy, dx, dy = search(target, cw, src, frange(base_x * 0.85, base_x * 1.15, 0.01), frange(base_y * 0.85, base_y * 1.15, 0.01), a.max_aniso, 3)
    v, sx, sy, dx, dy = search(target, cw, src, frange(sx - 0.01, sx + 0.01, 0.0025), frange(sy - 0.01, sy + 0.01, 0.0025), a.max_aniso, 2)
    # fein: halbe Auflösung, nur noch die Verschiebung
    fw, fh = tw // 2, th // 2
    target_f = mask(a.target, fw, fh)
    src_f = Scaled(mask(a.source, sw // 2, sh // 2), sw // 2)
    rows, _ = src_f.scaled(sx, sy)
    v, fdx, fdy = best_shift(target_f, fw, rows, 0, (dx * 2, dy * 2), 2)
    print(f'{sx:.4f} {sy:.4f} {fdx * 2} {fdy * 2} {v:.4f}')


if __name__ == '__main__':
    main()
