import { regionTimeZone, setRegion, zoneFileStamp } from '@cmx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { applyRegion, loadRegion } from '../../apps/server/src/region';
import { httpHarness } from './helpers';

/** Regel 173: Zeitzone aus der Installation, nach einem Wechsel des Landes sofort die neue. */
describe('Zeitzone der Installation', () => {
  const tz = process.env.TZ;
  afterEach(() => {
    delete process.env.CMX_TZ;
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
    setRegion('CH');
  });

  it('Installer-Zeitzone gilt, bis ein anderes Land gewählt wird; Versand und Prozess ziehen mit', async () => {
    const { api, srv: s } = await httpHarness();
    expect((await loadRegion(s.db)).timeZone).toBe('Europe/Zurich');
    process.env.CMX_TZ = 'Europe/Lisbon';
    expect((await api.settings.get()).timeZone).toBe('Europe/Lisbon');
    expect([regionTimeZone(), process.env.TZ]).toEqual(['Europe/Lisbon', 'Europe/Lisbon']);
    // dasselbe Land nochmals speichern ändert nichts
    expect((await api.settings.update({ defaultCountry: 'CH' })).timeZone).toBe('Europe/Lisbon');

    const user = (await s.db.query('SELECT id FROM app_user ORDER BY created_at LIMIT 1')).rows[0].id as string;
    const receipt = (await s.db.query('SELECT id FROM receipt LIMIT 1')).rows[0].id as string;
    await s.db.query("INSERT INTO mail_settings (user_id, smtp_host, smtp_port, smtp_tls, from_address, from_name, smtp_user, timezone) VALUES ($1, 'mail.example.invalid', 587, 'starttls', 'a@example.invalid', 'A', '', 'Europe/Lisbon') ON CONFLICT (user_id) DO UPDATE SET timezone = 'Europe/Lisbon'", [user]);
    // Versandplan: täglich 09:00 in Lissabon bleibt 09:00, neu in Tallinn
    await s.db.query(
      `INSERT INTO receipt_delivery_rule (id, user_id, receipt_id, receipt_version, frequency, start_date, send_time, timezone, recipient, subject, body, settings_version, pdf_name, pdf_bytes, pdf_sha256, next_at)
       VALUES (gen_random_uuid(), $1, $2, 1, 'daily', '2027-01-01', '09:00', 'Europe/Lisbon', 'b@example.invalid', 'x', 'x', 1, 'x.pdf', 'x', repeat('0', 64), '2027-01-01T09:00:00Z')`,
      [user, receipt],
    );

    const saved = await api.settings.update({ defaultCountry: 'EE' });
    expect(saved.timeZone).toBe('Europe/Tallinn');
    // sofort: Prozess, erneuter Abruf, und auch der Sicherungsdienst liest dieselbe Zeitzone
    expect([regionTimeZone(), process.env.TZ, (await loadRegion(s.db)).timeZone]).toEqual(['Europe/Tallinn', 'Europe/Tallinn', 'Europe/Tallinn']);
    expect((await api.settings.get()).timeZone).toBe('Europe/Tallinn');
    expect((await s.db.query('SELECT timezone FROM mail_settings WHERE user_id = $1', [user])).rows[0].timezone).toBe('Europe/Tallinn');
    expect((await s.db.query('SELECT timezone, next_at FROM receipt_delivery_rule WHERE receipt_id = $1', [receipt])).rows[0]).toEqual({ timezone: 'Europe/Tallinn', next_at: '2027-01-01T07:00:00.000Z' });
    expect(new Date('2026-12-29T20:51:00Z').getHours()).toBe(22);

    applyRegion({ defaultCountry: 'CH', timeZone: 'Europe/Zurich' });
    expect(zoneFileStamp('2026-12-29T20:51:00Z')).toBe('2026-12-29-21-51');
  });
});
