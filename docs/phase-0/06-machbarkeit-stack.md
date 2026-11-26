# Isolierte Machbarkeitsnachweise (tatsächlich ausgeführt am 26.11.2026)

| Prüfung | Ergebnis |
|---|---|
| Node | v24.10.0 (Engines: ≥ 22.12) |
| React 19.2.4 + HeroUI 3.2.8 + Vite 7.3.7 + Tailwind 4.3.5 | Installiert ohne Peer-Konflikt, `npm audit`: 0 Schwachstellen |
| HeroUI 3 Peers | verlangt React ≥ 19, Tailwind ≥ 4, react-aria-components → Tailwind ist Pflicht |
| `@vitejs/plugin-react@6` | **inkompatibel** (verlangt Vite 8) → 5.2.0 gepinnt |
| Vitest | 5.1.2 (kompatibel mit Vite 7; jest-dom 8 verlangt Vitest 5) |
| Laufzeit im Browser | Chromium (Playwright 1.65): alle 35 Routen ohne Konsolenfehler |
| HeroUI-Komposition | Checkbox/Radio/Switch benötigen `.Content` um Control+Label (sonst nicht bedienbar) – in CMX Core gekapselt |
| Produktionsbuild | erfolgreich, kein Mock-Code enthalten; Mock im Produktionsmodus verweigert |
| PostgreSQL 16.16 (Docker, Wegwerf-Container) | `02-datenmodell.sql` fehlerfrei: 56 Tabellen, 0 JSON-Spalten; Constraints R05/R06/R11/R13/SSH bestätigt |

Nicht geprüft: Ubuntu 24.04/SSH-Bootstrap, Pocket ID, Ollama/Qwen, externe Dienste (keine autorisierte Zielumgebung).
