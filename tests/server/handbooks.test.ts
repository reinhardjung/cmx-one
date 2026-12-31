import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { syncSystemDocuments, SYSTEM_DOCS } from '../../apps/server/src/pdf/system-docs';
import { Client, startServer } from './helpers';

const TONI = randomUUID();

/** Kachel „Handbücher“ (Regel 185): Ordner aus Regel 180, zuletzt angesehen je Person */
describe('Handbücher', () => {
  it('zuletzt angesehene zuerst, je Person; andere Dateien werden nicht gemerkt', async () => {
    const s = await startServer({ maxUploadBytes: 5 * 1024 * 1024 });
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    expect(await api.handbooks.list()).toEqual({ folder: null, items: [] });
    await syncSystemDocuments(s.db, s.config);
    const first = await api.handbooks.list();
    expect(first.folder).toMatchObject({ area: 'support' });
    expect(first.items).toHaveLength(SYSTEM_DOCS.length);
    expect(first.items.every((h) => h.viewedAt === null && !h.title.endsWith('.pdf'))).toBe(true);
    expect(first.items.map((h) => h.title)).toEqual([...first.items.map((h) => h.title)].sort((a, b) => a.localeCompare(b, 'de-CH')));

    const last = first.items.at(-1)!;
    await api.handbooks.viewed(last.id);
    await api.handbooks.viewed(first.items[1]!.id);
    await api.handbooks.viewed(last.id);
    expect((await api.handbooks.list()).items.slice(0, 3).map((h) => h.id)).toEqual([last.id, first.items[1]!.id, first.items[0]!.id]);
    expect((await s.db.query('SELECT count(*)::int AS n FROM file_view')).rows[0].n).toBe(2);

    // eigene Datei im Unterordner gehört dazu, eine Datei ausserhalb nicht
    const sub = await api.folders.save({ name: 'Eigene', parentId: first.folder!.id, area: 'support' });
    const own = await api.files.upload(new File(['Text'], 'Notfallplan.txt', { type: 'text/plain' }), { area: 'support', folderId: sub.id });
    const other = await api.files.upload(new File(['%PDF-1.4'], 'Rechnung.pdf', { type: 'application/pdf' }), {});
    await api.handbooks.viewed(other.id);
    const now = await api.handbooks.list();
    expect(now.items.find((h) => h.id === own.id)?.title).toBe('Notfallplan');
    expect(now.items.some((h) => h.id === other.id)).toBe(false);
    expect((await s.db.query('SELECT count(*)::int AS n FROM file_view')).rows[0].n).toBe(2);
    expect((await c.req('GET', `/api/v1/handbooks/${other.id}/content`)).status).toBe(404);
    expect((await c.req('GET', `/api/v1/handbooks/${randomUUID()}/content`)).status).toBe(404);

    // PDF zum Lesen im Browser, andere Typen als Download
    const pdf = await c.req('GET', last.url);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toMatch(/^inline/);
    expect(pdf.headers.get('content-security-policy')).not.toContain('sandbox');
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 4))).toBe('%PDF');
    expect((await c.req('GET', `/api/v1/handbooks/${own.id}/content`)).headers.get('content-disposition')).toMatch(/^attachment/);

    // was eine andere Person angesehen hat, zählt nicht mit
    await s.db.query("INSERT INTO app_user (id, oidc_subject, display_name, email, role) VALUES ($1, 'toni', 'Toni', 't@example.ch', 'member')", [TONI]);
    await s.db.query('UPDATE file_view SET user_id = $1', [TONI]);
    expect((await api.handbooks.list()).items.every((h) => h.viewedAt === null)).toBe(true);
    // im Papierkorb = weg
    await s.db.query('UPDATE file SET deleted_at = now() WHERE id = $1', [last.id]);
    expect((await api.handbooks.list()).items.some((h) => h.id === last.id)).toBe(false);
    expect((await c.req('GET', last.url)).status).toBe(404);
  });

  it('ohne Anmeldung kein Zugriff', async () => {
    const s = await startServer();
    expect((await new Client(s.url).req('GET', '/api/v1/handbooks')).status).toBe(401);
  });
});
