# Sicherheit

Sicherheitsmodell in Phase 0 festlegen: eine Installation pro Kunde; Rollen und Datensatzrechte serverseitig; sichere OIDC-/Session- und Logout-Verarbeitung; CSRF-/Origin- und Uploadschutz; minimierte Geheimnisse; Audit; private Netze; sichere Backups und getestete Wiederherstellung.

Mock-Authentifizierung und simulierte Rechte nur in isolierten Entwicklungs-/Testumgebungen. Produktionsbuilds dürfen keine Mock-Anmeldung als Fallback enthalten. Keine echten Zugangsdaten, Tokens, Schlüssel oder Kundendaten in Repo, Tests oder Artefakte.

KI ausschliesslich selbst betrieben: Ollama und ausdrücklich freigegebenes Qwen-Modell, keine externen KI-Dienste. Quellrechte und Zugriff vor Inferenz und Ergebnisbereitstellung prüfen; generierter Text darf keine Befugnisse oder Shellbefehle definieren. Ausführliche Zielgrenzen in Phase 0 konkretisieren.
