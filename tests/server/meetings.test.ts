import { loadConfig, ConfigError } from '../../apps/server/src/config';
import { meetingHooks } from '../../apps/server/src/routes/meetings';
import type { MailMessage, SmtpConfig } from '../../apps/server/src/mail/smtp';
import { meetingJoinUrl, meetOrigin } from '@cmx/contracts';
import { sid } from '@cmx/fixtures';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loginAs, setupOidc } from './oidc-helpers';

/** 1.13 Videokonferenzen mit MiroTalk: Installationsadresse, Beitritt, Einladung per E-Mail, nur eigene Konferenzen. */
afterEach(() => {
  delete meetingHooks.transport;
});

describe('Videokonferenzen (MiroTalk)', () => {
  it('Konferenzadresse nur als reiner https-Ursprung der Installation', () => {
    const base = { CMX_DATABASE_URL: 'postgres://x', NODE_ENV: 'production', CMX_PUBLIC_ORIGIN: 'https://one.example.ch', CMX_OIDC_ISSUER: 'https://login.example.ch', CMX_OIDC_CLIENT_ID: 'c', CMX_OIDC_CLIENT_SECRET: 's', CMX_INSTANCE_KEY: Buffer.alloc(32).toString('base64') };
    expect(loadConfig({ ...base, CMX_MEET_URL: 'https://meet.example.ch/' }).meetUrl).toBe('https://meet.example.ch');
    expect(loadConfig(base).meetUrl).toBe('');
    for (const bad of ['http://meet.example.ch', 'https://u:p@meet.example.ch', 'https://meet.example.ch/raum', 'https://meet.example.ch?x=1', 'https://meet.example.ch#a', 'kein-link'])
      expect(() => loadConfig({ ...base, CMX_MEET_URL: bad })).toThrow(ConfigError);
    expect(meetOrigin('http://127.0.0.1:9', true)).toBe('http://127.0.0.1:9');
    const room = `cmx-${'a'.repeat(32)}`;
    expect(meetingJoinUrl('https://meet.example.ch', room)).toBe(`https://meet.example.ch/join?room=${room}`);
    const host = new URL(meetingJoinUrl('https://meet.example.ch', room, { name: 'Ada\nLovelace' }));
    expect(Object.fromEntries(host.searchParams)).toMatchObject({ room, roomPassword: '0', name: 'Ada Lovelace', audio: '1', video: '1', screen: '0', notify: '0', duration: 'unlimited' });
    expect(meetingJoinUrl('https://meet.example.ch', '../admin')).toBe('');
  });

  it('Meetings eröffnet nur CMX (Regel 98): Beitritt des Besitzers mit Token von MiroTalk, Gästelink ohne', async () => {
    const seen: { url?: string; auth?: string; body: Record<string, unknown> }[] = [];
    let status = 200;
    const miro = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(raw) as Record<string, unknown> });
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(status === 200 ? { token: 'kopf.inhalt.signatur' } : { error: 'Unauthorized!' }));
      });
    });
    await new Promise<void>((r) => miro.listen(0, '127.0.0.1', r));
    try {
      const { srv, idp } = await setupOidc();
      srv.config.meetUrl = 'https://meet.example.invalid';
      srv.config.meetHost = { url: `http://127.0.0.1:${(miro.address() as AddressInfo).port}`, apiKey: 'schluessel', user: 'cmx-gastgeber', password: 'geheim' };
      const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada Muster');
      const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');
      const m = await ada.api.meetings.save(null, { title: 'Besprechung', plannedAt: null, contactIds: [], notes: [] });
      const q = new URL((await ada.api.meetings.joinUrl(m.id)).url).searchParams;
      expect(q.get('token')).toBe('kopf.inhalt.signatur');
      expect(q.get('room')).toBe(m.room);
      expect(seen).toEqual([{ url: '/api/v1/token', auth: 'schluessel', body: { username: 'cmx-gastgeber', password: 'geheim', presenter: true, expire: '12h' } }]);
      // Gästelink und fremde Meetings: nie ein Token
      expect(m.inviteUrl).toBe(`https://meet.example.invalid/join?room=${m.room}`);
      await expect(ben.api.meetings.joinUrl(m.id)).rejects.toMatchObject({ code: 'not_found' });
      expect(seen).toHaveLength(1);
      // MiroTalk lehnt ab oder ist weg: klare Meldung statt Beitritt ohne Rechte
      status = 403;
      await expect(ada.api.meetings.joinUrl(m.id)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('MiroTalk') });
    } finally {
      miro.close();
    }
  });

  it('Gastgeber-Zugang nur vollständig', () => {
    const base = { CMX_DATABASE_URL: 'postgres://x', NODE_ENV: 'test' };
    const host = { CMX_MEET_API_URL: 'http://mirotalk:3010', CMX_MEET_API_KEY: 'k', CMX_MEET_HOST_USER: 'u', CMX_MEET_HOST_PASSWORD: 'p' };
    expect(loadConfig({ ...base, ...host }).meetHost).toEqual({ url: 'http://mirotalk:3010', apiKey: 'k', user: 'u', password: 'p' });
    expect(loadConfig(base).meetHost).toBeNull();
    expect(() => loadConfig({ ...base, ...host, CMX_MEET_API_KEY: '' })).toThrow(ConfigError);
  });

  it('Einladung über den persönlichen Versand, Beitritt mit Namen, fremde Konferenzen unsichtbar', async () => {
    const { srv, idp } = await setupOidc();
    srv.config.meetUrl = 'https://meet.example.invalid';
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada Muster');
    const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');
    const m = await ada.api.meetings.save(null, { title: 'Offertbesprechung', plannedAt: '2026-12-03T09:30:00.000Z', contactIds: [sid(3, 1)], notes: [] });
    expect(await ada.api.meetings.config()).toEqual({ configured: true, origin: 'https://meet.example.invalid', simulated: false });
    expect(m.inviteUrl).toBe(`https://meet.example.invalid/join?room=${m.room}`);
    expect(new URL((await ada.api.meetings.joinUrl(m.id)).url).searchParams.get('name')).toBe('Ada Muster');

    // ohne persönlichen Versand keine Einladung
    await expect(ada.api.meetings.invite(m.id, { recipients: [{ email: 'alex@example.invalid', name: 'Alex' }], message: '' })).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('E-Mail-Versand') });
    await ada.api.mail.saveSettings({ smtpHost: 'smtp.example.invalid', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'ada@example.invalid', fromName: 'Ada Muster', smtpUser: 'ada', password: 'Smtp-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
    const sent: { cfg: SmtpConfig; msg: MailMessage }[] = [];
    meetingHooks.transport = async (cfg, msg) => {
      if (msg.to === 'kaputt@example.invalid') throw new Error('550 Empfänger unbekannt');
      sent.push({ cfg, msg });
      return { messageId: 'x' };
    };
    const after = await ada.api.meetings.invite(m.id, { recipients: [{ email: 'alex@example.invalid', name: 'Alex Sommer' }, { email: 'kaputt@example.invalid', name: '' }], message: 'Bitte Unterlagen bereithalten.' });
    expect(after.invites.map((i) => [i.email, i.state])).toEqual([
      ['alex@example.invalid', 'sent'],
      ['kaputt@example.invalid', 'failed'],
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.cfg).toMatchObject({ host: 'smtp.example.invalid', user: 'ada', password: 'Smtp-Geheim-1' });
    expect(sent[0]!.msg).toMatchObject({ to: 'alex@example.invalid', subject: 'Einladung: Offertbesprechung', from: { address: 'ada@example.invalid', name: 'Ada Muster' } });
    expect(sent[0]!.msg.text).toContain('Guten Tag Alex Sommer');
    expect(sent[0]!.msg.text).toContain('Donnerstag, 03.12.2026, 10:30 Uhr');
    expect(sent[0]!.msg.text).toContain(m.inviteUrl);
    expect(sent[0]!.msg.text).toContain('Bitte Unterlagen bereithalten.');
    expect(sent[0]!.msg.text).not.toContain('name=');

    // nur der Eigentümer sieht und steuert seine Konferenz – auch nicht die Administration
    await expect(ben.api.meetings.get(m.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(ben.api.meetings.start(m.id)).rejects.toMatchObject({ code: 'not_found' });
    expect((await ben.api.meetings.list()).length).toBe(0);
    // unsichtbare Kontakte lassen sich nicht zuordnen
    const book = await ben.api.addressBooks.save(null, { name: 'Ben privat', kind: 'private', groupId: null });
    const secret = await ben.api.contacts.save({ data: { ...(await ben.api.contacts.get(sid(3, 2))), id: undefined, addressBookId: book.id } as never });
    await expect(ada.api.meetings.save(m.id, { title: 'Offertbesprechung', plannedAt: null, contactIds: [secret.id], notes: [] }, after.version)).rejects.toMatchObject({ code: 'validation' });
  });

  it('Standardmenü (15.12.2026): archivieren, duplizieren, Papierkorb, wiederherstellen, endgültig löschen; Teilnehmende nachtragen', async () => {
    const { srv, idp } = await setupOidc();
    srv.config.meetUrl = 'https://meet.example.invalid';
    const ada = await loginAs(srv, idp, 'ada', 'cmx_admin', 'Ada Muster');
    const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');
    const m = await ada.api.meetings.save(null, { title: 'Jahresgespräch', plannedAt: null, contactIds: [sid(3, 1)], notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-03', time: '', text: 'Agenda' }] });
    expect(m.archived).toBe(false);

    const arch = await ada.api.meetings.setArchived(m.id, true);
    expect(arch.archived).toBe(true);
    expect((await ada.api.meetings.setArchived(m.id, false)).archived).toBe(false);

    const copy = await ada.api.meetings.duplicate(m.id);
    expect(copy).toMatchObject({ title: 'Jahresgespräch', state: 'planned', contactIds: [sid(3, 1)], notes: [{ text: 'Agenda' }], archived: false });
    expect(copy.room).not.toBe(m.room);
    await expect(ben.api.meetings.duplicate(m.id)).rejects.toMatchObject({ code: 'not_found' });

    // Löschen legt in den Papierkorb (nur für den Besitzer sichtbar)
    await ada.api.meetings.remove(copy.id);
    expect((await ada.api.meetings.list()).map((x) => x.id)).not.toContain(copy.id);
    await expect(ada.api.meetings.get(copy.id)).rejects.toMatchObject({ code: 'not_found' });
    expect((await ada.api.trash.list()).filter((t) => t.entity === 'meeting').map((t) => t.id)).toEqual([copy.id]);
    expect((await ben.api.trash.list()).filter((t) => t.entity === 'meeting')).toEqual([]);
    await expect(ben.api.trash.restore('meeting', copy.id)).rejects.toMatchObject({ code: 'not_found' });

    await ada.api.trash.restore('meeting', copy.id);
    expect((await ada.api.meetings.get(copy.id)).title).toBe('Jahresgespräch');
    await ada.api.meetings.remove(copy.id);
    await ada.api.trash.purge('meeting', copy.id);
    expect((await ada.api.trash.list()).filter((t) => t.entity === 'meeting')).toEqual([]);

    // Beendet: Teilnehmende nachtragen (Tätigkeit nachträglich), erfasste nicht entfernen
    const started = await ada.api.meetings.start(m.id);
    // ohne Planung gestartet: Start wird „Geplant am“ (17.12.2026)
    if (!m.plannedAt) expect(started.plannedAt).toBe(started.startedAt);
    const ended = await ada.api.meetings.end(m.id, [], (await ada.api.meetings.get(m.id)).version);
    const before = (await ada.api.contacts.get(sid(3, 2))).activities?.length ?? 0;
    const late = await ada.api.meetings.save(m.id, { title: m.title, plannedAt: null, contactIds: [sid(3, 1), sid(3, 2)], notes: [] }, ended.version);
    expect(late.contactIds).toEqual([sid(3, 1), sid(3, 2)]);
    expect((await ada.api.contacts.get(sid(3, 2))).activities?.length ?? 0).toBe(before + 1);
    await expect(ada.api.meetings.save(m.id, { title: m.title, plannedAt: null, contactIds: [sid(3, 2)], notes: [] }, late.version)).rejects.toMatchObject({ code: 'validation' });
  });

  it('Neustart (16.12.2026): beendetes Meeting im selben Raum, Gästelink bleibt; fremde Räume nicht übernehmbar', async () => {
    const { srv, idp } = await setupOidc();
    srv.config.meetUrl = 'https://meet.example.invalid';
    const ada = await loginAs(srv, idp, 'ada', 'cmx_admin', 'Ada Muster');
    const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');
    const m = await ada.api.meetings.save(null, { title: 'Kundengespräch', plannedAt: null, contactIds: [], notes: [] });
    await ada.api.meetings.start(m.id);
    await ada.api.meetings.end(m.id, [], (await ada.api.meetings.get(m.id)).version);
    const again = await ada.api.meetings.save(null, { title: m.title, plannedAt: null, contactIds: [], notes: [], reuseRoomOf: m.id });
    expect(again.id).not.toBe(m.id);
    expect(again.room).toBe(m.room);
    expect(again.inviteUrl).toBe(m.inviteUrl);
    await expect(ben.api.meetings.save(null, { title: 'X', plannedAt: null, contactIds: [], notes: [], reuseRoomOf: m.id })).rejects.toMatchObject({ code: 'not_found' });
  });
});
