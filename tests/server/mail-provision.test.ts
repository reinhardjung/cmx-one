import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { provisionHooks } from '../../apps/server/src/mail/provision';
import { loginAs, setupOidc } from './oidc-helpers';

/** Postfach je CMX-Benutzer (15.12.2026): beim ersten Login automatisch in Stalwart, verbunden und im Tresor. */
const until = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> => {
  for (let i = 0; i < 40; i++) {
    const v = await fn();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
};

/** Nachbildung der Stalwart-Verwaltung (x:Domain, x:Account) */
/** Grenze für App-Passwörter: eine Änderung gilt wie bei Stalwart erst nach ReloadSettings */
const appPasswords = { max: 5, pending: 5 };

function fakeStalwart(existing: string[]) {
  const accounts = existing.map((name, i) => ({ id: `a${i}`, name, aliases: {} as Record<string, { name: string }> }));
  const created: { name: string; secret: string }[] = [];
  const aliases: Record<string, string[]> = {};
  provisionHooks.fetch = (async (_url: string, init: RequestInit) => {
    const [[method, args]] = JSON.parse(String(init.body)).methodCalls as [string, Record<string, unknown>][];
    const reply = (out: unknown) => new Response(JSON.stringify({ methodResponses: [[method, out, '0']] }), { status: 200 });
    if (method === 'x:Domain/query') return reply({ ids: ['d1'] });
    if (method === 'x:Domain/get') return reply({ list: [{ id: 'd1', name: 'example.ch' }] });
    if (method === 'x:Account/query') return reply({ ids: accounts.map((a) => a.id) });
    if (method === 'x:Account/get') return reply({ list: accounts });
    if (method === 'x:Account/set' && args.update) {
      for (const [id, u] of Object.entries(args.update as Record<string, { aliases: Record<string, { name: string }> }>)) aliases[accounts.find((a) => a.id === id)!.name] = Object.values(u.aliases).map((x) => x.name);
      return reply({});
    }
    if (method === 'x:Account/set' && args.destroy) {
      for (const id of args.destroy as string[]) accounts.splice(accounts.findIndex((a) => a.id === id), 1);
      return reply({});
    }
    if (method === 'x:Account/set') {
      const u = (args.create as Record<string, { name: string; credentials: Record<string, { secret: string }> }>).u!;
      const id = `n${created.length}`;
      accounts.push({ id, name: u.name, aliases: {} });
      created.push({ name: u.name, secret: u.credentials['0']!.secret });
      return reply({ created: { u: { id } } });
    }
    if (method === 'x:Authentication/get') return reply({ list: [{ maxAppPasswords: appPasswords.max }] });
    if (method === 'x:Authentication/set') appPasswords.pending = (args.update as { singleton: { maxAppPasswords: number } }).singleton.maxAppPasswords;
    if (method === 'x:Action/set') appPasswords.max = appPasswords.pending;
    return reply({});
  }) as typeof fetch;
  return Object.assign(created, { aliases, names: () => accounts.map((a) => a.name) });
}

async function provisionFile(adopt: Record<string, string>) {
  const file = join(await mkdtemp(join(tmpdir(), 'cmx-mail-')), 'prov.json');
  await writeFile(file, JSON.stringify({ url: 'http://stalwart:8080', user: 'admin', password: 'verwaltung-geheim-1', domain: 'example.ch', imapHost: 'mail.example.ch', imapPort: 993, webmailUrl: 'https://webmail.example.ch', scheme: 'vorname', adopt }));
  return file;
}

afterEach(() => {
  provisionHooks.fetch = undefined;
});

describe('Postfach je CMX-Benutzer', () => {
  it('legt beim ersten Login ein Postfach an, verbindet es und legt das Passwort in den Tresor – nur einmal', async () => {
    const { srv, idp } = await setupOidc();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-mail-'));
    const file = join(dir, 'prov.json');
    await writeFile(file, JSON.stringify({ url: 'http://stalwart:8080', user: 'admin', password: 'verwaltung-geheim-1', domain: 'example.ch', imapHost: 'mail.example.ch', imapPort: 993, webmailUrl: 'https://webmail.example.ch', scheme: 'vorname', adopt: { chef: 'chef-bestehend-1' } }));
    srv.config.mailProvisionFile = file;
    const created = fakeStalwart(['chef', 'ada', 'postmaster']);

    // Mitarbeiterin „Ada“: ada@ ist schon vergeben → ada2@
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    const items = await until(() => ada.api.vault.list(), (v) => v.length >= 1);
    expect(items.map((i) => i.title)).toEqual(['Postfach ada2@example.ch']);
    expect(created.map((c) => c.name)).toEqual(['ada2']);
    expect((await ada.api.vault.getNote(items[0]!.id)).text).toContain(created[0]!.secret);
    const box = await ada.api.mailbox.settings();
    expect(box).toMatchObject({ imapHost: 'mail.example.ch', username: 'ada2@example.ch', configured: true });
    expect(JSON.stringify((await srv.db.query('SELECT * FROM user_mailbox')).rows)).not.toContain(created[0]!.secret);

    // zweite Anmeldung: kein weiteres Postfach
    await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await new Promise((r) => setTimeout(r, 300));
    expect(created).toHaveLength(1);

    // Administrator: bestehendes Postfach der Installation wird übernommen, nicht neu angelegt
    const chef = await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    const mine = await until(() => chef.api.vault.list(), (v) => v.some((i) => i.title.startsWith('Postfach')));
    const note = mine.find((i) => i.title === 'Postfach chef@example.ch')!;
    expect((await chef.api.vault.getNote(note.id)).text).toContain('chef-bestehend-1');
    expect(created).toHaveLength(1);
  });

  it('ohne Einrichtung (leere Datei) passiert nichts, die Anmeldung funktioniert', async () => {
    const { srv, idp } = await setupOidc();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-mail-'));
    const file = join(dir, 'prov.json');
    await writeFile(file, '');
    srv.config.mailProvisionFile = file;
    const created = fakeStalwart([]);
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await new Promise((r) => setTimeout(r, 300));
    expect(created).toHaveLength(0);
    expect(await ada.api.vault.list()).toEqual([]);
  });

  it('Administrator: Postfach nach der Admin-E-Mail auch bei anderem Namen übernommen; gleicher Vorname bekommt ein eigenes', async () => {
    const { srv, idp } = await setupOidc();
    srv.config.mailProvisionFile = await provisionFile({ info: 'info-bestehend-1' });
    const created = fakeStalwart(['info']);
    const address = async (id: string) => (await srv.db.query('SELECT mail_address FROM app_user WHERE id = $1', [id])).rows[0].mail_address as string | null;

    // E-Mail info@…, Name „Reinhard Jung“: info@ (mit postmaster@) statt eines zweiten Postfachs, reinhard@ als Alias
    const first = await loginAs(srv, idp, 'info', 'cmx_admin', 'Reinhard Jung');
    expect(await until(() => address(first.id), (a) => !!a)).toBe('info@example.ch');
    expect(created).toHaveLength(0);
    expect(created.aliases).toEqual({ info: ['reinhard'] });

    // zweiter Administrator, dessen Name auf das schon vergebene Postfach passt: eigenes Postfach
    const second = await loginAs(srv, idp, 'zwei', 'cmx_admin', 'Info Muster');
    expect(await until(() => address(second.id), (a) => !!a)).toBe('info2@example.ch');
    expect(created.map((c) => c.name)).toEqual(['info2']);
  });

  it('scheitert das Speichern in CMX, bleibt kein verwaistes Konto; der nächste Versuch bekommt denselben Namen', async () => {
    const { srv, idp } = await setupOidc();
    srv.config.mailProvisionFile = await provisionFile({});
    const created = fakeStalwart([]);
    await srv.db.query('ALTER TABLE user_mailbox RENAME TO user_mailbox_weg');
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await until(async () => created.length === 1 && created.names().length === 0, Boolean);
    expect(created.map((c) => c.name)).toEqual(['ada']);
    expect(created.names()).toEqual([]);
    await srv.db.query('ALTER TABLE user_mailbox_weg RENAME TO user_mailbox');
    await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    const box = await until(() => ada.api.mailbox.settings(), (b) => !!b?.configured);
    expect(box).toMatchObject({ username: 'ada@example.ch' });
  });

  /** Postfach der Übergabe-Adresse (Token für Bulwark), ohne Prüfung der Signatur */
  const ssoMailbox = (url: string) => JSON.parse(Buffer.from(new URL(url).searchParams.get('token')!.split('.')[1]!, 'base64url').toString('utf8')).mailbox as string;
  const withSso = async (srv: Awaited<ReturnType<typeof setupOidc>>['srv'], url = 'http://stalwart:8080') => {
    const file = join(await mkdtemp(join(tmpdir(), 'cmx-mail-')), 'prov.json');
    await writeFile(file, JSON.stringify({ url, user: 'admin', password: 'verwaltung-geheim-1', domain: 'example.ch', imapHost: 'mail.example.ch', imapPort: 993, webmailUrl: 'https://webmail.example.ch', scheme: 'vorname', adopt: {}, webmailSso: { secret: 's'.repeat(40), issuer: 'cmx-one' } }));
    srv.config.mailProvisionFile = file;
  };
  const settings = { imapPort: 993, imapTls: 'imaps' as const, folder: 'INBOX', webmailUrl: '', password: 'egal-was-1', expectedVersion: 1 };

  it('Webmail: meldet im bereitgestellten Postfach an, auch wenn im Dashboard ein anderes verbunden ist (24.12.2026)', async () => {
    const { srv, idp } = await setupOidc();
    await withSso(srv);
    fakeStalwart([]);
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await until(() => ada.api.mailbox.settings(), (v) => v.configured);
    expect(ssoMailbox((await ada.api.mailbox.webmailLogin()).url)).toBe('ada@example.ch');
    await ada.api.mailbox.save({ ...settings, imapHost: 'imap.anderswo.example', username: 'ada@anderswo.example' });
    expect(ssoMailbox((await ada.api.mailbox.webmailLogin()).url)).toBe('ada@example.ch');
  });

  it('Webmail: eine fremde Adresse in den eigenen Postfach-Einstellungen öffnet nie das fremde Postfach (24.12.2026)', async () => {
    const { srv, idp } = await setupOidc();
    await withSso(srv);
    fakeStalwart(['chef', 'admin']);
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await until(() => ada.api.mailbox.settings(), (v) => v.configured);
    await ada.api.mailbox.save({ ...settings, imapHost: 'mail.example.ch', username: 'chef@example.ch' });
    expect(ssoMailbox((await ada.api.mailbox.webmailLogin()).url)).toBe('ada@example.ch');
  });

  it('Webmail: ohne Postfach wird es beim Öffnen angelegt; ohne Anmeldung gibt es keine Übergabe (24.12.2026)', async () => {
    const { srv, idp } = await setupOidc();
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await withSso(srv);
    const created = fakeStalwart([]);
    expect(ssoMailbox((await ada.api.mailbox.webmailLogin()).url)).toBe('ada@example.ch');
    expect(created.map((c) => c.name)).toEqual(['ada']);
    const res = await fetch(`${srv.url}/api/v1/mailbox/webmail-login`);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain('token=');
  });

  it('Webmail: hebt die Grenze für App-Passwörter an (sonst scheitert die sechste Anmeldung in 8 Stunden, 24.12.2026)', async () => {
    const { srv, idp } = await setupOidc();
    await withSso(srv, 'http://stalwart-grenze:8080');
    Object.assign(appPasswords, { max: 5, pending: 5 });
    fakeStalwart([]);
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await ada.api.mailbox.webmailLogin();
    expect(appPasswords.max).toBe(50);
  });
});
