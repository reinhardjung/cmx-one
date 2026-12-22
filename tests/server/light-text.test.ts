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
});
