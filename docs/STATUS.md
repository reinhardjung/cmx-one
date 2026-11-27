# Statusbericht CMX One Next

Stand: 27.11.2026. Kein Deployment, keine produktiven Systeme berührt.

| Phase | Status | Nachweis |
|---|---|---|
| 0 Produkt/Architektur | **abgeschlossen**; O1, O3–O14 am 27.11. entschieden, O2 (Umfang weiterer Module) folgt vom Auftraggeber | `docs/phase-0/` |
| 1 CMX Core | **abgeschlossen** | `packages/core`, Katalog `#/catalog?module=start` (nur Preview) |
| 2 Application Shell | **abgeschlossen** | Shell, Navigation, Suche, Benachrichtigungen, Einstellungen, Themes, Responsive |
| 3 Frontend Edition | **abgeschlossen für bestätigte Anforderungen**; Platzhalter für unspezifizierte Bereiche | 21 Funktions-E2E-, 48 visuelle Tests bestanden |
| 4 Backend/PostgreSQL | **abgeschlossen** (Node.js + pg, SQL-Migrationen, alle Ressourcen, CAMT) | `apps/server`, `docs/phase-4/bericht.md` |
| 5 Pocket ID + Tresor | **nächste Phase**: OIDC, Tresor/Zugangsdaten nach Entscheidung O14 | – |
| 6 Integrationen | wartet; alle Dienste klar als simuliert gekennzeichnet | – |
| 7 Infrastruktur | wartet; benötigt autorisierte isolierte Zielumgebung | – |

## Prüfungen (zuletzt ausgeführt, 27.11.2026)

- `npm run typecheck` (Root, Web, Server) – bestanden
- `npm test` – 39/39 (Regeln, CAMT, Vertragssuite gegen Mock)
- `npm run test:server` – 84/84 (Vertragssuite über HTTP-Adapter + Sicherheit, Integrität, Konflikt, Konkurrenz, Daten gegen PostgreSQL 16)
- `npm run test:e2e` – 69/69 (21 funktional, 48 visuell, Mock)
- `npm run test:e2e:backend` – 18/18 gegen echtes Backend (3 Mock-Steuerungstests übersprungen)
- `npm run check:contracts` – kein JSON/JSONB, kein Mock im Produktionsbuild
- `npm audit` – 0 Schwachstellen

## Bekannte Einschränkungen

- Datumsfelder sind native Eingaben; Darstellung folgt der Browsersprache.
- Kein automatischer axe-Barrierefreiheitsscan (Werkzeugfreigabe offen); Tastatur/Labels manuell und per E2E geprüft.
- Nur Chromium getestet.
- PDF bleibt druckbare HTML-Vorschau; Tresor/Zugangsdaten folgen in Phase 5; Backup, Monitoring, MiroTalk in Phase 6 (Backend meldet sie als „nicht angebunden“).
