#!/usr/bin/env python3
"""CMX-One-Doku: Markdown -> gestaltetes PDF (Chrome headless, keine Projektabhängigkeiten).

Aufruf:  python3 build.py quelle.md ziel.pdf [--logo logo.png | logo.svg | logo.b64.txt]

Frontmatter am Anfang der Markdown-Datei:
---
title: CMX One – Frontend-Architektur und Designsystem
subtitle: React 19 · HeroUI 3 · Vite 7 · CMX Core
kicker: Technische Dokumentation
version: 1.0
date: 19.11.2026
author: CMX One Entwicklung
---
"""
import re, sys, base64, subprocess, tempfile, pathlib, html, datetime, markdown

HERE = pathlib.Path(__file__).resolve().parent


def parse_frontmatter(text):
    meta = {}
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if m:
        for line in m.group(1).splitlines():
            if ":" in line:
                k, v = line.split(":", 1); meta[k.strip()] = v.strip()
        text = text[m.end():]
    return meta, text

def preprocess(md):
    # Callouts:  > [!NOTE] Titel  /  [!WARNING]  /  [!TIP]
    def callout(m):
        kind, title, body = m.group(1).lower(), m.group(2).strip(), m.group(3)
        body = re.sub(r"^> ?", "", body, flags=re.M)
        label = title or {"note": "Hinweis", "warning": "Achtung", "tip": "Empfehlung"}[kind]
        return f'<div class="callout {kind}" markdown="1"><span class="ct">{label}</span>\n\n{body}\n</div>\n'
    md = re.sub(r"^> \[!(NOTE|WARNING|TIP)\](.*)\n((?:>.*\n?)*)", callout, md, flags=re.M)
    # Status-Badges
    for tag, cls in (("IST", "ist"), ("SOLL", "soll"), ("OFFEN", "offen")):
        md = md.replace(f"[{tag}]", f'<span class="badge {cls}">{tag}</span>')
    return md

def build_toc(body):
    toc, n = [], 0
    def add_id(m):
        nonlocal n
        level, text = m.group(1), m.group(2)
        n += 1; hid = f"s{n}"
        plain = re.sub("<[^>]+>", "", text)
        if level == "2": toc.append([hid, plain, []])
        elif toc: toc[-1][2].append((hid, plain))
        return f'<h{level} id="{hid}">{text}</h{level}>'
    body = re.sub(r"<h([23])>(.*?)</h\1>", add_id, body)
    items = "".join(
        f'<li><a href="#{h}">{html.escape(t)}</a>' +
        (("<ol>" + "".join(f'<li><a href="#{a}">{html.escape(b)}</a></li>' for a, b in subs) + "</ol>") if subs else "")
        + "</li>" for h, t, subs in toc)
    return body, f'<section class="toc"><h2>Inhalt</h2><ol>{items}</ol></section>'

def main():
    args = sys.argv[1:]
    logo = None
    if "--logo" in args:
        i = args.index("--logo"); logo = pathlib.Path(args[i + 1]).resolve(); del args[i:i + 2]
    src, out = pathlib.Path(args[0]), pathlib.Path(args[1]).resolve()
    meta, md = parse_frontmatter(src.read_text(encoding="utf-8"))
    # Pläne: ![[datei.svg]] wird als SVG eingebettet
    md = re.sub(r"^!\[\[(.+?\.svg)\]\]$", lambda m: '<div class="plan">' + (src.parent / m.group(1)).read_text(encoding="utf-8") + "</div>", md, flags=re.M)
    body = markdown.markdown(preprocess(md), extensions=["tables", "fenced_code", "md_in_html", "sane_lists"])
    body, toc = build_toc(body)
    e = lambda k, d="": html.escape(meta.get(k, d))
    if logo and logo.name.endswith(".txt"):          # base64-Textdatei (z. B. aus dem Projekt)
        logo_src = "data:image/png;base64," + re.sub(r"\s", "", logo.read_text())
    elif logo:
        mime = "image/svg+xml" if logo.suffix.lower() == ".svg" else "image/png"
        logo_src = f"data:{mime};base64," + base64.b64encode(logo.read_bytes()).decode()
    else:
        logo_src = None
    logo_html = f'<img src="{logo_src}">' if logo_src else ""
    hdr = ('url("data:image/svg+xml;base64,' + base64.b64encode(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><image href="{logo_src}" width="30" height="20" preserveAspectRatio="xMaxYMid meet"/></svg>'.encode()).decode() + '")'
        ) if logo_src else '"CMX ONE"'
    cover = f"""<section class="cover"><div class="top"><div class="brandname">CMX ONE</div>
      <div class="logo">{logo_html}</div></div><div class="spacer"></div>
      <div class="bar"></div><div class="kicker">{e('kicker','Technische Dokumentation')}</div><h1>{e('title')}</h1>
      <div class="subtitle">{e('subtitle')}</div>
      <div class="meta"><div><b>Version</b>{e('version','1.0')}</div>
      <div><b>Stand</b>{e('date', datetime.date.today().strftime('%d.%m.%Y'))}</div>
      <div><b>Verfasser</b>{e('author','CMX One Entwicklung')}</div></div><div class="foot"></div></section>"""
    doc = f"""<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>{e('title')}</title>
      <link rel="stylesheet" href="{(HERE/'style.css').as_uri()}">
      <style>@page {{ @top-left {{ content: "{meta.get('title','').replace('"','')}"; }}
        @top-right {{ content: {hdr}; }} }}</style></head><body>
      {cover}{toc}<main>{body}</main></body></html>"""
    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8", dir=src.parent.resolve()) as f:
        f.write(doc); tmp = pathlib.Path(f.name)
    try:
        subprocess.run(["/opt/pw-browsers/chromium", "--headless", "--no-sandbox", "--disable-gpu", "--no-pdf-header-footer",
                        "--allow-file-access-from-files", f"--print-to-pdf={out}", tmp.as_uri()],
                       check=True, capture_output=True)
    finally:
        tmp.unlink(missing_ok=True)
    print(f"PDF erstellt: {out}")

if __name__ == "__main__":
    main()