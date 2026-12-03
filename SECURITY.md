# Sicherheit

Sicherheitsmodell in Phase 0 festlegen: eine Installation pro Kunde; Rollen und Datensatzrechte serverseitig; sichere OIDC-/Session- und Logout-Verarbeitung; CSRF-/Origin- und Uploadschutz; minimierte Geheimnisse; Audit; private Netze; sichere Backups und getestete Wiederherstellung.

Mock-Authentifizierung und simulierte Rechte nur in isolierten Entwicklungs-/Testumgebungen. Produktionsbuilds dürfen keine Mock-Anmeldung als Fallback enthalten. Keine echten Zugangsdaten, Tokens, Schlüssel oder Kundendaten in Repo, Tests oder Artefakte.

WebDAV (6.4) nur mit Anwendungspasswörtern (zufällig, nur einmal angezeigt, nur als SHA-256 gespeichert, widerrufbar) per Basic über HTTPS; nie mit Sitzungs-Cookies (kein CSRF), Fehlversuche je IP und Benutzer begrenzt, Rechte wie in der Oberfläche. Texterkennung startet Werkzeuge nur mit festem Pfad ohne Shell, mit Zeit-, Ausgabe-, Seiten- und Pixelgrenzen; Office-Archive werden ohne DTD/Entitäten und mit ZIP-Grenzen gelesen.

KI ausschliesslich selbst betrieben: Ollama und ausdrücklich freigegebenes Qwen-Modell, keine externen KI-Dienste. Quellrechte und Zugriff vor Inferenz und Ergebnisbereitstellung prüfen; generierter Text darf keine Befugnisse oder Shellbefehle definieren. Ausführliche Zielgrenzen in Phase 0 konkretisieren.
