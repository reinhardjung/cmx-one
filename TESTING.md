# Teststrategie

Jede Aufgabe hat messbare Akzeptanzkriterien und relevante automatisierte Tests. Ein fehlgeschlagener relevanter Test ist zu beheben oder offen als Blockade zu melden. Keine unerfüllten Tests als bestanden ausgeben.

Phase 1 prüft Komponenten, Tastatur, Barrierefreiheit, Themes und Viewports. Phase 3 testet alle bestätigten Nutzerreisen mit deterministischen Mock-Daten, Erfolg/Fehler/Leer/Laden/Rechten sowie visuelle Regressionen. Produktive APIs benötigen Integritäts-, Konkurrenz-, Isolation-, Sicherheits- und Export-/Restoretests. Integrationen einzeln isoliert prüfen. Betrieb erhält Installation-, Update-, Backup-/Restore- und End-to-End-Prüfungen.

Prüfungen risikogerecht auswählen, verbindlich nach `AGENTS.md` (Abschnitt „Testumfang nach Art der Änderung“); die volle Suite nur auf Anweisung oder vor einem Release-Tag, nie nach jedem Edit.
