# Architekturentscheidungen

| ID | Entscheidung | Status |
|---|---|---|
| ADR-01 | Separate Installation je Kunde; keine gemeinsame Mandanteninstallation | verbindlicher Nutzerauftrag |
| ADR-02 | UI/UX First, Contract First, modulweise Integration, testgetriebene Qualität | verbindlicher Nutzerauftrag |
| ADR-03 | React 19, HeroUI 3, Vite 7 und CMX Core | verbindlicher Nutzerauftrag |
| ADR-04 | PostgreSQL, keine JSON-/JSONB-Datenbankfelder | verbindlicher Nutzerauftrag; alle Datenmodelle darauf prüfen |
| ADR-05 | Selbst betriebene KI mit Ollama und freigegebenem Qwen; keine externe KI. Einzige Ausnahme (Inhaber, 23.12.2026): Claude darf Websites für Astro- und WordPress-Instanzen generieren, mit eigenem API-Schlüssel der Installation, Vorgabe aus (`SECURITY.md`). Dafür die Abhängigkeit `@anthropic-ai/sdk` in `apps/server`, feste Version | verbindlicher Nutzerauftrag |
| ADR-06 | Phasenwechsel selbstständig nach Prüfung; produktives Deployment nur bei ausdrücklich autorisiertem Ziel | verbindlicher Nutzerauftrag |
| ADR-07 | Integration separat durch Adapter; vor nächster Integration einzeln abnehmen | verbindlicher Nutzerauftrag |
| ADR-08 | CMX Guard als Produktbestandteil | Widerspruch: aktuelle Nennung gegen frühere ausdrückliche Aussage, dass kein Guard existiert; nicht implementieren ohne Klärung |

Weitere Datenmodell-, Sicherheits- und Betriebsentscheidungen sind Phase-0-Arbeit; Empfehlungen sind keine bestätigten Produktanforderungen.
