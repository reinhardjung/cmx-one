# Phasenabnahme

| Phase | Mindestens nachzuweisen |
|---|---|
| 0 | Anforderungen und offene Lücken nachvollziehbar, Modulgrenzen, Datenmodell ohne JSON/JSONB, Rechte-/API-/Integrations- und Testverträge; kritische Machbarkeit isoliert geprüft oder Blockade belegt. |
| 1 | Komponentenkatalog für bestätigte Standards; Tastatur, Zustände und Themes geprüft; keine parallelen Modulstandards. |
| 2 | Shell und Navigation funktionieren ohne produktive Dienste; Desktop, Tablet, Smartphone und beide Themes geprüft. |
| 3 | Alle bestätigten Nutzerreisen interaktiv mit Mocks, einschliesslich Fehler, Leer/Laden und Rechte; visuelle und UI-Tests bestanden. |
| 4 | Transaktions- und Berechtigungsgrenzen, fachliche Regeln, APIs und Datenintegrität je Modul getestet. |
| 5 | OIDC, Session, Logout und Autorisierung einschliesslich Negativfällen getestet; Mock-Fallback in Produktion ausgeschlossen. |
| 6 | Für jede Integration definierter Vertrag, Sicherheits-, Fehler- und isolierter Funktionstest; Einzelabnahme. |
| 7 | Reproduzierbare isolierte Installation und Updates, überwachte Dienste, Backup-/Restore- und End-to-End-Nachweis; produktiver Einsatz nur separat freigegeben. |

Weitere messbare Detailkriterien erstellt Phase 0 anhand der vollständigen bestätigten Produktanforderungen.
