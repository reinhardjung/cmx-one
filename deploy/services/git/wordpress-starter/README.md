# Kunden-Website mit WordPress (CMX One)

Block-Theme und Seiten einer WordPress-Website. Erstellt aus der Vorlage `cmx/wordpress-starter`.

- `theme/`: das Theme. Farben, Schriften und Abstände in `theme.json`, weitere Stile in `style.css`, Vorlagen in `templates/` und `parts/`, Bilder in `assets/bilder/`.
- `content/website.json`: Liste der Seiten mit Adresse, Titel und Beschreibung, dazu die Startseite. `content/pages/<adresse>.html`: Inhalt jeder Seite als Blockmarkup.
- `theme/functions.php` ist das einzige PHP und gehört zur Vorlage. Andere PHP-Dateien, JavaScript und Plugins liefert CMX One nicht aus.

Ein Push auf `main` prüft und packt die Dateien; CMX One spielt sie auf die Temp-Domain. Live geht die Website mit „Auf Live übernehmen“.

Seiten, die in WP-Admin geändert wurden, überschreibt eine neue Fassung nicht, ausser es wird beim Generieren ausdrücklich gewählt. Updates, Plugins und Benutzer bleiben in WP-Admin.
