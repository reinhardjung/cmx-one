# Verbindliche Phasen

- **0 – Produkt und Architektur:** Anforderungen, Rollen, Daten, API, Integrationsgrenzen, Sicherheit, Tests, Risiken und frühe isolierte Machbarkeit.
- **1 – CMX Core:** Designsystem und visuell überprüfbarer Komponentenkatalog.
- **2 – Application Shell:** Navigation, Header, Profil, Einstellungen, Themes und Responsive; nur simulierte Daten/Schnittstellen.
- **3 – Frontend Edition:** sämtliche bestätigten Nutzerreisen interaktiv mit reproduzierbaren Mocks und UI-/visuellen Tests; keine produktiven Dienste.
- **4 – Backend:** nach Abschluss und Prüfung der Frontend Edition PostgreSQL, Migrationen, APIs und Fachlogik modulweise.
- **5 – Pocket ID und Sicherheit:** nach Backend-Umsetzung produktive Identität, Sessions und Autorisierung.
- **6 – Externe Anwendungen:** nach Pocket ID jede Integration einzeln implementieren und abnehmen.
- **7 – Infrastruktur:** nach den Integrationen Installation, Container, Netz, Backup/Restore, Monitoring, Updates und End-to-End-Nachweise.

Phase 0 beginnt zuerst. Alle Phasen anschliessend selbstständig in Reihenfolge umsetzen und prüfen; frühe isolierte Machbarkeitsprüfungen kritischer Integrationen sind in Phase 0 erlaubt, sie ersetzen die späteren Produktintegrationen nicht.
