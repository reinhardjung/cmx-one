import { SECURITY_NOTICE_PAGES } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { currentNotices, noticeTick } from '../../apps/server/src/notices';
import { buildContactReportPdf, contactReportData, contactReportSettings, saveContactReportSettings } from '../../apps/server/src/reports/contact-report';
import { Client, startServer } from './helpers';

/** Aktuelle Warnungen des BACS (Regel 126, 24.12.2026) */
const entry = (date: string, title: string, slug: string) => `<p>${date}</p><h3>${title}</h3><p>Text</p><a href="/de/${slug}">Mehr</a>`;
const NOW = new Date('2026-12-24T08:00:00Z');
const later = (h: number) => new Date(NOW.getTime() + h * 3_600_000);

describe('Aktuelle Warnungen des BACS', () => {
  it('einmal am Tag abrufen, bei Ausfall oder Umbau bleiben die bisherigen stehen, entfernte verschwinden', async () => {
    const s = await startServer();
    let warning = entry('10. Dezember 2026', 'Phishing A', 'warnung-a') + entry('9. Dezember 2026', 'Phishing B', 'warnung-b') + entry('1. Mai 2026', 'Alt', 'alt');
    let calls = 0;
    const log: string[] = [];
    const get = async (url: string) => (calls++, { url, status: 200, body: Buffer.from(url === SECURITY_NOTICE_PAGES.warning ? warning : entry('15. Dezember 2026', 'Woche 50', '26w50-de')) });
    const run = (now: Date, g: typeof get = get) => noticeTick(s.db, (m) => log.push(m), g, now);
    const titles = async () => (await currentNotices(s.db)).items.map((x) => x.title);

    await run(NOW);
    expect(await titles()).toEqual(['Woche 50', 'Phishing A', 'Phishing B']);
    await run(later(23));
    expect(calls).toBe(2);
    warning = '<div id="app"></div>';
    await run(later(24));
    expect(calls).toBe(4);
    expect(log.join()).toContain('umgebaut');
    expect(await titles()).toEqual(['Woche 50', 'Phishing A', 'Phishing B']);
    await run(later(48), async () => Promise.reject(new Error('nicht erreichbar')));
    expect(await titles()).toHaveLength(3);
    warning = entry('10. Dezember 2026', 'Phishing A (Update)', 'warnung-a');
    await run(later(72));
    expect(await titles()).toEqual(['Woche 50', 'Phishing A (Update)']);

    const c = new Client(s.url);
    expect((await c.req('GET', '/api/v1/security-notices')).status).toBe(401);
    await c.login('member');
    expect(await (await c.req('GET', '/api/v1/security-notices')).json()).toMatchObject({
      items: [{ url: 'https://www.bacs.admin.ch/de/26w50-de', kind: 'weekly', title: 'Woche 50', publishedOn: '2026-12-15' }, { kind: 'warning' }],
      updatedAt: later(72).toISOString(),
    });
    // 90 Tage ohne neue Meldungen: alles weg
    await run(later(24 * 120), async () => Promise.reject(new Error('nicht erreichbar')));
    expect(await currentNotices(s.db)).toMatchObject({ items: [] });
  });

  it('Kundenbericht: Vorgabe aus, eingeschaltet nur Meldungen des Zeitraums mit Link', async () => {
    const s = await startServer();
    const id = randomUUID();
    await s.db.query("INSERT INTO contact (id, kind, display_name) VALUES ($1, 'organization', 'Muster AG')", [id]);
    await s.db.query("INSERT INTO security_notice (url, kind, title, published_on) VALUES ('https://www.bacs.admin.ch/de/a', 'warning', 'Phishing A', '2026-11-25'), ('https://www.bacs.admin.ch/de/b', 'weekly', 'Woche 51', '2026-12-24'), ('https://www.bacs.admin.ch/de/c', 'warning', 'Zu neu', '2026-12-25')");
    const period = { start: '2026-11-25', end: '2026-12-25' };
    const data = async () => contactReportData(s.db, s.config, id, period, (await contactReportSettings(s.db, id)).sections);
    expect((await data()).warnings).toEqual([]);
    const user = (await s.db.query('SELECT id FROM app_user LIMIT 1')).rows[0].id;
    await s.db.query('INSERT INTO contact_report_setting (contact_id, enabled) VALUES ($1, true)', [id]);
    expect((await contactReportSettings(s.db, id)).sections).not.toContain('warnings');
    await saveContactReportSettings(s.db, id, user, true, ['tickets', 'warnings']);
    const d = await data();
    expect(d.warnings.map((x) => x.title)).toEqual(['Phishing A', 'Woche 51']);
    const pdf = buildContactReportPdf(d, NOW).toString('latin1');
    for (const t of ['Aktuelle Warnungen', 'Phishing A', '25.11.2026', '/URI (https://www.bacs.admin.ch/de/a)']) expect(pdf, t).toContain(t);
    expect(pdf).not.toContain('Zu neu');
  });
});
