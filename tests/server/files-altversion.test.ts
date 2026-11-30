import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** CMX Files wie Altversion: endgültiges Löschen entfernt auch den gespeicherten Inhalt. */
describe('Dateien wie CMX One', () => {
  it('Papierkorb: endgültig löschen und leeren entfernen den Dateiinhalt vom Speicher', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const path = async (id: string) => {
      const key = (await s.db.query('SELECT storage_key FROM file WHERE id = $1', [id])).rows[0].storage_key as string;
      return join(s.config.storageDir, 'objects', key.slice(0, 2), key);
    };
    const a = await api.files.upload(new File(['eins'], 'eins.txt', { type: 'text/plain' }), {});
    const b = await api.files.upload(new File(['zwei'], 'zwei.txt', { type: 'text/plain' }), {});
    const pa = await path(a.id);
    const pb = await path(b.id);
    expect(existsSync(pa) && existsSync(pb)).toBe(true);
    await api.files.remove(a.id, a.version);
    await api.trash.purge('file', a.id);
    expect(existsSync(pa)).toBe(false);
    expect(existsSync(pb)).toBe(true);
    await api.files.remove(b.id, b.version);
    const r = await api.trash.empty();
    expect(r.purged).toBeGreaterThanOrEqual(1);
    expect(existsSync(pb)).toBe(false);
    expect((await api.trash.list()).some((t) => t.id === b.id)).toBe(false);
  });
});
