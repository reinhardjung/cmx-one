# Sicherheit

Sicherheitsmodell in Phase 0 festlegen: eine Installation pro Kunde; Rollen und Datensatzrechte serverseitig; sichere OIDC-/Session- und Logout-Verarbeitung; CSRF-/Origin- und Uploadschutz; minimierte Geheimnisse; Audit; private Netze; sichere Backups und getestete Wiederherstellung.

Mock-Authentifizierung und simulierte Rechte nur in isolierten Entwicklungs-/Testumgebungen. Produktionsbuilds dürfen keine Mock-Anmeldung als Fallback enthalten. Keine echten Zugangsdaten, Tokens, Schlüssel oder Kundendaten in Repo, Tests oder Artefakte.

WebDAV (6.4) nur mit Anwendungspasswörtern (zufällig, nur einmal angezeigt, nur als SHA-256 gespeichert, widerrufbar) per Basic über HTTPS; nie mit Sitzungs-Cookies (kein CSRF), Fehlversuche je IP und Benutzer begrenzt, Rechte wie in der Oberfläche. Texterkennung startet Werkzeuge nur mit festem Pfad ohne Shell, mit Zeit-, Ausgabe-, Seiten- und Pixelgrenzen; Office-Archive werden ohne DTD/Entitäten und mit ZIP-Grenzen gelesen.

Terminal (7.1): SSH-Passwörter, private Schlüssel und Host-Schlüsselprüfung bleiben ausschliesslich in Termix; CMX überträgt nur Name, Adresse, Port und Benutzer und gibt den Eintrag nur der Termix-Administratorrolle frei. Der Connector-Benutzer hat keine Adminrechte und darf selbst keine Snippets ausführen. Snippets laufen nur nach Freigabe des angezeigten Inhalts (SHA-256) mit einmaligem Token (2 Minuten, nur im URL-Fragment) in der Sitzung des angemeldeten Termix-Benutzers; Inhalt Base64-kodiert, ohne Steuerzeichen, höchstens 16 000 Zeichen. Öffnen und Ausführen nur für die Administration; die Termix-Registrierung ist ausser während der Ersteinrichtung geschlossen.

Plattformdienste (7.2): Prüfziele stammen nur aus der Installationskonfiguration, Prüfungen sind lesend, ohne Weiterleitungen, mit Zeitgrenze und festen Ergebniscodes. Der Supportzugang gilt 30 Minuten für die lesende Prüfung genau eines Dienstes; der Schlüssel wird einmal angezeigt und nur als SHA-256 gespeichert, Fehlversuche je IP gesperrt, Kontingent je Freigabe, Widerruf sofort wirksam; Aufrufe fremder Herkunft mit Browser-Origin werden abgewiesen.

KI ausschliesslich selbst betrieben: Ollama und ausdrücklich freigegebenes Qwen-Modell, keine externen KI-Dienste. Quellrechte und Zugriff vor Inferenz und Ergebnisbereitstellung prüfen; generierter Text darf keine Befugnisse oder Shellbefehle definieren. Ausführliche Zielgrenzen in Phase 0 konkretisieren.
