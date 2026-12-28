# Kunden-Website (CMX One)

Astro + Lumos, Inhalte mit Keystatic. Erstellt aus der Vorlage `cmx/astro-starter`.

## Arbeiten

```bash
npm install
npm run dev     # Vorschau unter http://localhost:4321
npm run cms     # Keystatic unter http://localhost:4321/keystatic (schreibt nach src/content/)
git push        # main → CI baut → CMX One liefert aus
```

- **Lumos für Astro** (1.0.7) liefert Aussehen und Bausteine: `src/components/`. Vor dem Bauen `LUMOS.md` lesen. Kein Tailwind.
- **Eigenes Design:** Farben, Schriften, Rundungen und Abstände als Werte in `src/styles/base.css`, Aufbau in `src/pages/`. Eigene Bausteine nach `src/components/content/`.
- **Name, Menü, Fusszeile:** `src/content/website.json`, auch in Keystatic.
- **Neue Lumos-Version:** nicht automatisch. Jede Website behält ihre Fassung, bis man sie bewusst wechselt und testet.
- **Immer statisch:** Die Website wird zu reinem HTML gebaut. Formulare, Shop und Login laufen über CMX One, nicht in der Website.
- **Formulare:** Komponente `src/components/Formular.astro` mit der Formular-Adresse aus CMX One (Instanz-Editor → Formulare). CMX sendet jede Einsendung als E-Mail an die dort eingetragenen Empfänger. Die Felder kommen aus `src/components/form/`, `name` immer angeben:

  ```astro
  <Formular adresse="https://forms.example.ch/f/…" betreff="Kontaktanfrage" class="form-fields">
    <Input label="Name" name="Name" required />
    <Input variant="email" name="email" required />
    <Textarea label="Nachricht" name="Nachricht" required />
    <Button element="button" type="submit">Senden</Button>
  </Formular>
  ```

- **Geheimnisse** (SMTP, Zahlungsschlüssel) gehören nie ins Repo und nicht in die Website.
