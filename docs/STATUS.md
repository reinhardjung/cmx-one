# Statusbericht CMX One Next

Stand: 26.11.2026. Kein Deployment, keine produktiven Systeme berührt.

| Phase | Status | Nachweis |
|---|---|---|
| 0 Produkt/Architektur | **abgeschlossen**, mit offenen Punkten O1–O14 | `docs/phase-0/` |
| 1 CMX Core | **abgeschlossen** | `packages/core`, Katalog `#/catalog?module=start` (nur Preview) |
| 2 Application Shell | **abgeschlossen** | Shell, Navigation, Suche, Benachrichtigungen, Einstellungen, Themes, Responsive |
| 3 Frontend Edition | **abgeschlossen für bestätigte Anforderungen**; Platzhalter für unspezifizierte Bereiche | 32 Unit-, 21 Funktions-E2E-, 48 visuelle Tests bestanden |
| 4 Backend/PostgreSQL | **blockiert**: Backend-Technologie nicht freigegeben (O3); Datenmodell vorbereitet und geprüft | `02-datenmodell.sql` |
| 5 Pocket ID | wartet auf Phase 4; Vertrag + HTTP-Adapter vorbereitet | – |
| 6 Integrationen | wartet; alle Dienste klar als simuliert gekennzeichnet | – |
| 7 Infrastruktur | wartet; benötigt autorisierte isolierte Zielumgebung | – |

## Prüfungen (zuletzt ausgeführt)

- `npm run typecheck` – bestanden
- `npm test` – 32/32 bestanden
- `npm run test:e2e` – 69/69 bestanden (21 funktional, 48 visuell)
- `npm run check:contracts` – kein JSON/JSONB, kein Mock im Produktionsbuild, Mock-Produktionsbuild verweigert
- PostgreSQL 16 DDL- und Constraint-Probe – bestanden (einmalig, Wegwerf-Container)

## Bekannte Einschränkungen

- Datumsfelder sind native Eingaben; Darstellung folgt der Browsersprache.
- Kein automatischer axe-Barrierefreiheitsscan (Werkzeugfreigabe offen); Tastatur/Labels manuell und per E2E geprüft.
- Nur Chromium getestet.
- Dateiupload, PDF-Erzeugung, Tresor-Kryptografie und Monitoring sind in der Frontend Edition simuliert.
