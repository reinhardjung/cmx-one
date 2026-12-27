import { EMPTY_TILE } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Einfacher Editor (Regel 102): Texte werden am Server bereinigt, die Suche sieht nur den lesbaren Text. */
describe('Formatierte Texte am Server', () => {
  it('bereinigt HTML beim Speichern, lässt reinen Text unverändert und findet formatierte Wörter', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const base = { name: 'P', status: 'planned' as const, progress: 0, startDate: null, dueDate: null, contactId: null, responsibleUserId: null, priority: 'normal' as const, fileIds: [] };
    const save = (name: string, description: string) => api.projects.save({ data: { ...base, name, description } as never });
    const plain = 'Zeile 1\n  a < b && c > d\n\n<b>so getippt</b> &amp;';
    expect((await save('Text', plain)).description).toBe(plain);
    const f = await save('Formatiert', '<p>Wichtig: Um<strong onclick="x()">bau</strong>arbeiten</p><script>alert(1)</script><ul><li>Müller &amp; Co</li></ul><a href="javascript:alert(1)">x</a>');
    expect(f.description).toBe('<p>Wichtig: Um<strong>bau</strong>arbeiten</p><ul><li>Müller &amp; Co</li></ul><p><a>x</a></p>');
    // HTML ohne Formatierung wird wieder reiner Text
    expect((await save('Schlicht', '<p>eins</p><p>zwei</p>')).description).toBe('eins\nzwei');
    const find = async (q: string) => (await api.projects.list({ search: q, page: 1, pageSize: 50 } as never)).items.map((x) => x.name);
    expect(await find('Umbauarbeiten')).toEqual(['Formatiert']);
    expect(await find('Müller & Co')).toEqual(['Formatiert']);
    expect(await find('strong')).toEqual([]);
  });

  // Ausweitung 27.12.2026: Nachschlagetabellen, Tresor, Kacheln und Displays
  it('bereinigt auch Nachschlagewerte, Tresor-Notizen, Kacheltext und die Zeile am Empfang', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('admin');
    const api = c.api();
    const dirty = '<p>Bitte <strong onclick="x()">sofort</strong></p><script>x</script>';
    const clean = '<p>Bitte <strong>sofort</strong></p>';
    const plain = 'eins\n<b>so getippt</b> &amp; zwei';

    const text = await api.lookups.create('receipt.text', 'Lieferhinweis');
    expect((await api.lookups.update(text.id, { description: dirty })).description).toBe(clean);
    expect((await api.lookups.update(text.id, { description: plain })).description).toBe(plain);

    const n = await api.vault.saveNote({ data: { title: 'Notiz', text: dirty } });
    expect((await api.vault.getNote(n.id)).text).toBe(clean);
    expect((await api.vault.saveNote({ id: n.id, expectedVersion: n.version, data: { title: 'Notiz', text: `${plain}\n` } })).text).toBe(`${plain}\n`);

    // Die Grenze zählt den lesbaren Text; die Datenbank hat Platz für die Formatierung
    const long = `<p>${'<strong>ab</strong> '.repeat(66)}</p>`;
    const tile = { ...EMPTY_TILE, name: 'Hinweis', source: 'general', metric: 'text', type: 'text' as const };
    expect((await api.displayTiles.save(undefined, { ...tile, text: dirty })).text).toBe(clean);
    expect((await api.displayTiles.save(undefined, { ...tile, text: long })).text).toContain('<strong>ab</strong>');
    await expect(api.displayTiles.save(undefined, { ...tile, text: 'x'.repeat(401) })).rejects.toMatchObject({ code: 'validation' });
    await s.db.query("INSERT INTO display_device (id, name, screen, line, secret_hash) VALUES (gen_random_uuid(), 'Empfang', 'empfang', $1, repeat('a', 64))", [`<p>${'x'.repeat(700)}</p>`]);
  });
});
