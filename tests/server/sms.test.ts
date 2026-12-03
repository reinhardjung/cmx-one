import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';
import { startFakeSmsly } from './fake-smsly';

/** 8.5 SMS wie Altversion (SMSly): Einstellungen, Zugang prüfen ohne Versand, Versandkennung, kein Neuversand. */
async function setup() {
  const sms = await startFakeSmsly();
  const s = await startServer({ smslyUrl: sms.url });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  return { s, c, api, sms };
}

describe('8.5 SMS', () => {
  it('Einstellungen: Schlüssel verschlüsselt und nie zurückgegeben, Absender geprüft, Zugang prüfen ohne SMS', async () => {
    const { s, api, sms } = await setup();
    const s0 = await api.sms.settings();
    expect(s0).toEqual({ sender: '', apiKeyConfigured: false, configured: false, version: 0 });
    await expect(api.sms.saveSettings({ sender: 'ab', expectedVersion: 0 })).rejects.toMatchObject({ code: 'validation' });
    const s1 = await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
    expect(s1).toEqual({ sender: 'CMXOne', apiKeyConfigured: true, configured: true, version: 1 });
    const raw = (await s.db.query('SELECT api_key FROM sms_settings')).rows[0].api_key as Buffer;
    expect(raw.toString('latin1')).not.toContain(sms.key);
    expect(JSON.stringify(await api.sms.settings())).not.toContain(sms.key);
    await expect(api.sms.saveSettings({ sender: 'CMXOne', expectedVersion: 0 })).rejects.toMatchObject({ code: 'conflict' });
    expect(await api.sms.check()).toEqual({ credits: 42 });
    expect(sms.sent).toHaveLength(0);
    // nicht freigegebener Absender
    await api.sms.saveSettings({ sender: 'Fremd', expectedVersion: 1 });
    await expect(api.sms.check()).rejects.toMatchObject({ code: 'validation' });
    // falscher Schlüssel
    await api.sms.saveSettings({ sender: 'CMXOne', apiKey: 'falscher-schluessel-123456', expectedVersion: 2 });
    await expect(api.sms.check()).rejects.toMatchObject({ code: 'unavailable' });
    // Leserolle darf nicht einrichten
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().sms.saveSettings({ sender: 'X12', expectedVersion: 3 })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Versand: einmal je Versandkennung, Tätigkeit beim Kontakt, abgewiesen/unklar ohne Neuversand, Postausgang', async () => {
    const { api, sms } = await setup();
    expect(await api.sms.send({ idempotencyKey: 'k-unconfigured', recipient: '+41791234567', message: 'x' }).catch((e) => e.code)).toBe('unavailable');
    await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
    const contact = (await api.contacts.list({ page: 1, pageSize: 1 })).items[0]!;
    const before = (await api.contacts.get(contact.id)).activities.length;
    const m = await api.sms.send({ idempotencyKey: 'key-0001', recipient: '+41791234567', message: 'Termin morgen 9 Uhr bestätigt.', contactId: contact.id });
    expect(m).toMatchObject({ state: 'accepted', providerId: '1001', purpose: 'manual', contactId: contact.id });
    expect(sms.sent).toEqual([{ to: '+41791234567', sender: 'CMXOne', message: 'Termin morgen 9 Uhr bestätigt.' }]);
    // gleiche Kennung: keine zweite SMS; anderer Inhalt: Konflikt
    expect((await api.sms.send({ idempotencyKey: 'key-0001', recipient: '+41791234567', message: 'Termin morgen 9 Uhr bestätigt.', contactId: contact.id })).id).toBe(m.id);
    expect(sms.sent).toHaveLength(1);
    await expect(api.sms.send({ idempotencyKey: 'key-0001', recipient: '+41791234567', message: 'anders' })).rejects.toMatchObject({ code: 'conflict' });
    const after = await api.contacts.get(contact.id);
    expect(after.activities).toHaveLength(before + 1);
    expect(after.activities[0]).toMatchObject({ source: 'sms', billable: false, info: 'SMS an +41791234567: Termin morgen 9 Uhr bestätigt.' });
    // abgewiesen, zurückgehalten, Verbindungsabbruch
    expect((await api.sms.send({ idempotencyKey: 'key-0402', recipient: '+41790000402', message: 'a' })).state).toBe('failed');
    expect((await api.sms.send({ idempotencyKey: 'key-0422', recipient: '+41790000422', message: 'a' })).state).toBe('unknown');
    const lost = await api.sms.send({ idempotencyKey: 'key-0999', recipient: '+41790000999', message: 'a' });
    expect(lost).toMatchObject({ state: 'unknown', error: expect.stringContaining('kein automatischer Neuversand') });
    // erneutes Absenden derselben Kennung sendet nicht erneut
    expect((await api.sms.send({ idempotencyKey: 'key-0999', recipient: '+41790000999', message: 'a' })).state).toBe('unknown');
    expect(sms.sent).toHaveLength(1);
    // Eingaben
    await expect(api.sms.send({ idempotencyKey: 'key-bad1', recipient: '0791234567', message: 'a' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.sms.send({ idempotencyKey: 'key-bad2', recipient: '+41791234567', message: 'x'.repeat(1531) })).rejects.toMatchObject({ code: 'validation' });
    const out = await api.sms.outbox();
    expect(out.map((x) => x.state)).toEqual(['unknown', 'unknown', 'failed', 'accepted']);
    expect(out[3]!.userName).not.toBe('');
  });

  it('Begrenzung je Benutzer und Stunde; Leserolle darf nicht senden', async () => {
    const { s, api, sms } = await setup();
    await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
    for (let i = 0; i < 30; i++) await api.sms.send({ idempotencyKey: `rate-${String(i).padStart(4, '0')}`, recipient: '+41791234567', message: `Nr ${i}` });
    await expect(api.sms.send({ idempotencyKey: 'rate-0031', recipient: '+41791234567', message: 'zu viel' })).rejects.toMatchObject({ code: 'conflict' });
    expect(sms.sent).toHaveLength(30);
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().sms.send({ idempotencyKey: 'ro-00001', recipient: '+41791234567', message: 'x' })).rejects.toMatchObject({ code: 'forbidden' });
  });
});
