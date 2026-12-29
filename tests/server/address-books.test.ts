import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, type CmxApi, type ContactInput } from '@cmx/contracts';
import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { startFakeCardDav, type FakeCardDav } from './fake-carddav';
import { Client, startServer } from './helpers';
import { loginAs, setupOidc } from './oidc-helpers';

/** 1.12 Adressbücher (Global/Team/Privat) und Abgleich mit Stalwart (CardDAV, lokaler Ersatzdienst). */
const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('Fehler erwartet');
};
const person = (bookId: string, first: string, last: string, email = ''): ContactInput => ({
  ...emptyContactInput(null, 'person', bookId),
  firstName: first,
  lastName: last,
  persons: [
    {
      id: crypto.randomUUID(),
      isDefault: true,
      salutationId: null,
      firstName: first,
      lastName: last,
      jobTitle: '',
      department: '',
      role: '',
      greeting: '',
      birthday: null,
      label: 'Entscheiderin',
      channels: email ? [{ id: crypto.randomUUID(), type: 'email', value: email, isDefault: true, label: 'Geschäftlich' }] : [],
    },
  ],
});
const strip = <T extends { id: string; version: number }>(c: T) => {
  const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, sync: _s, ...rest } = c as unknown as Record<string, unknown> & T;
  return rest as unknown as ContactInput;
};

describe('Adressbücher: Sichtbarkeit', () => {
  it('Privat nur Eigentümer (auch nicht Administration), Team nur Gruppe, Löschen verschiebt Kontakte', async () => {
    // getrennte Identitäten (Entwicklungsanmeldung kennt nur einen Benutzer)
    const { srv, idp } = await setupOidc();
    const a = (await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef')).api;
    const mem = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    const m = mem.api;
    const memberId = mem.id;

    // Standardbuch ist vorhanden, bestehende Kontakte liegen darin
    const books = await a.addressBooks.list();
    expect(books[0]).toMatchObject({ id: DEFAULT_ADDRESS_BOOK_ID, kind: 'global', isDefault: true, canManage: true });
    expect(books[0]!.contactCount).toBeGreaterThan(0);
    expect((await m.addressBooks.list())[0]!.canManage).toBe(false);

    // privates Buch der Administration
    const priv = await a.addressBooks.save(null, { name: 'Admin privat', kind: 'private', groupId: null });
    const x = await a.contacts.save({ data: person(priv.id, 'Xaver', 'Geheim', 'xaver@example.invalid') });
    expect((await err(m.contacts.get(x.id))).code).toBe('not_found');
    expect((await m.contacts.list({ page: 1, pageSize: 500, search: 'Geheim' })).total).toBe(0);
    expect((await m.addressBooks.list()).some((b) => b.id === priv.id)).toBe(false);
    expect((await err(m.contacts.save({ data: person(priv.id, 'Einbruch', 'Versuch') }))).fieldErrors.some((f) => f.field === 'addressBookId')).toBe(true);
    // Regel 155: auch die Auswahl für die Zahlungsdatei verrät sie nicht
    const billId = sid(5, 2);
    await srv.db.query("UPDATE receipt SET contact_id = $2, area = 'purchase', status = 'accepted', payment_status = 'open' WHERE id = $1", [billId, x.id]);
    expect((await a.paymentOrders.candidates())[0]!.details.name).toContain('Geheim');
    expect((await m.paymentOrders.candidates())[0]).toMatchObject({ receiptId: billId, details: { name: '' } });
    // Dubletten verraten keine unsichtbaren Kontakte
    await a.contacts.save({ data: person(DEFAULT_ADDRESS_BOOK_ID, 'Xaver', 'Geheim', 'xaver@example.invalid') });
    expect((await m.contacts.duplicates()).some((d) => d.value === 'xaver@example.invalid')).toBe(false);
    expect((await a.contacts.duplicates()).some((d) => d.value === 'xaver@example.invalid')).toBe(true);

    // privates Buch eines Mitglieds: auch die Administration sieht es nicht
    const mine = await m.addressBooks.save(null, { name: 'Meine Kontakte', kind: 'private', groupId: null });
    const y = await m.contacts.save({ data: person(mine.id, 'Yvonne', 'Privat') });
    expect((await err(a.contacts.get(y.id))).code).toBe('not_found');
    expect((await a.addressBooks.list()).some((b) => b.id === mine.id)).toBe(false);
    expect((await err(a.addressBooks.saveSync(mine.id, { enabled: false, url: '', username: '' }))).code).toBe('not_found');

    // Mitglieder legen keine globalen Bücher an; die Art ist fest
    expect((await err(m.addressBooks.save(null, { name: 'Alle', kind: 'global', groupId: null }))).code).toBe('forbidden');
    expect((await err(m.addressBooks.save(mine.id, { name: 'Meine', kind: 'global', groupId: null }, mine.version))).code).toBe('validation');

    // Team: nur Gruppenmitglieder (und Administration)
    const group = await a.lookups.create('project.group', 'Vertrieb');
    expect((await err(a.addressBooks.save(null, { name: 'Vertrieb', kind: 'team', groupId: null }))).fieldErrors[0]!.field).toBe('groupId');
    const team = await a.addressBooks.save(null, { name: 'Vertrieb', kind: 'team', groupId: group.id });
    const t = await a.contacts.save({ data: person(team.id, 'Tina', 'Team') });
    expect((await err(m.contacts.get(t.id))).code).toBe('not_found');
    await a.groups.setMembers(group.id, [memberId]);
    expect((await m.contacts.get(t.id)).addressBookId).toBe(team.id);

    // Buch löschen: Kontakte wandern ins Zielbuch und werden dort sichtbar
    expect((await err(a.addressBooks.remove(DEFAULT_ADDRESS_BOOK_ID, priv.id))).code).toBe('validation');
    await a.addressBooks.remove(priv.id, DEFAULT_ADDRESS_BOOK_ID);
    expect((await m.contacts.get(x.id)).addressBookId).toBe(DEFAULT_ADDRESS_BOOK_ID);
    // Kontakte lassen sich zwischen sichtbaren Büchern verschieben
    const moved = await m.contacts.save({ id: y.id, expectedVersion: y.version, data: { ...strip(y), addressBookId: DEFAULT_ADDRESS_BOOK_ID } });
    expect((await a.contacts.get(moved.id)).lastName).toBe('Privat');
  });
});

describe('Adressbücher: Abgleich mit Stalwart (CardDAV)', () => {
  let dav: FakeCardDav;
  let api: CmxApi;
  let bookId: string;
  const ids: Record<string, string> = {};
  const hrefOf = (id: string) => [...dav.cards].find(([, c]) => c.card.includes(id))?.[0];
  it('gleicht in beide Richtungen ab, entscheidet Konflikte und behandelt Löschungen und Fehler', async () => {
    process.env.CMX_DAV_ALLOW_HTTP = '1';
    dav = await startFakeCardDav();
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('admin');
    api = c.api();
    bookId = (await api.addressBooks.save(null, { name: 'Stalwart', kind: 'global', groupId: null })).id;

    // ---- richtet den Abgleich sicher ein und prüft die Verbindung
    {
    const bad = await err(api.addressBooks.saveSync(bookId, { enabled: true, url: 'https://anna:pw@mail.example.invalid/dav/', username: 'anna', password: 'x' }));
    expect(bad.fieldErrors[0]!.field).toBe('url');
    expect((await err(api.addressBooks.saveSync(bookId, { enabled: true, url: dav.url, username: 'anna@example.invalid' }))).fieldErrors[0]!.field).toBe('password');
    const b = await api.addressBooks.saveSync(bookId, { enabled: true, url: dav.url, username: 'anna@example.invalid', password: 'app-passwort' });
    expect(b.sync).toMatchObject({ enabled: true, hasPassword: true, state: 'never' });
    expect(JSON.stringify(b)).not.toContain('app-passwort');
    expect(await api.addressBooks.testSync(bookId)).toMatchObject({ ok: true, message: expect.stringContaining('Kontakte') });

    }
    // ---- Erstabgleich überträgt in beide Richtungen, ohne CMX-Geschäftsfelder
    {
    const anna = await api.contacts.save({ data: { ...person(bookId, 'Anna', 'Muster', 'anna@example.invalid'), customerNumber: 'K-1001' } });
    ids.anna = anna.id;
    dav.put('remote-1.vcf', 'BEGIN:VCARD\nVERSION:4.0\nUID:remote-uid-1\nFN:Beat Remote\nN:Remote;Beat;;;\nEMAIL;TYPE=work:beat@example.invalid\nNOTE:Nur in Stalwart\nPHOTO:data:image/png;base64,iVBORw0KGgo=\nEND:VCARD\n');
    const b = await api.addressBooks.runSync(bookId);
    expect(b.sync).toMatchObject({ state: 'ok', error: null, conflicts: 0 });
    expect(b.sync!.last).toMatchObject({ pulled: 1, pushed: 1, conflicts: 0, failed: 0 });
    const card = dav.cards.get(`${anna.id}.vcf`)!.card;
    expect(card).toContain(`UID:urn:uuid:${anna.id}`);
    expect(card).toContain('EMAIL;TYPE=work;PREF=1:anna@example.invalid');
    expect(card).not.toContain('K-1001');
    expect(card).not.toMatch(/^REV:/m);
    const list = await api.contacts.list({ page: 1, pageSize: 50, filters: { addressBookId: bookId }, sort: { field: 'name', direction: 'asc' } });
    expect(list.items.map((c) => c.lastName)).toEqual(['Muster', 'Remote']);
    ids.beat = list.items[1]!.id;
    const beat = await api.contacts.get(ids.beat);
    expect(beat.sync).toMatchObject({ bookName: 'Stalwart', state: 'synced', conflict: null });
    // zweiter Lauf: nichts zu tun, keine Schreibzugriffe
    const before = dav.log.length;
    expect((await api.addressBooks.runSync(bookId)).sync!.last).toMatchObject({ pulled: 0, pushed: 0, deleted: 0 });
    expect(dav.log.slice(before).filter((l) => l.method === 'PUT' || l.method === 'DELETE')).toEqual([]);

    }
    // ---- lokale Änderung → bedingtes PUT, fremde Eigenschaften und UID bleiben erhalten
    {
    const beat = await api.contacts.get(ids.beat);
    expect((await api.contacts.get(ids.beat)).sync!.state).toBe('synced');
    const saved = await api.contacts.save({ id: beat.id, expectedVersion: beat.version, data: { ...strip(beat), persons: beat.persons.map((p) => ({ ...p, jobTitle: 'Leiter Einkauf' })) } });
    expect(saved.sync!.state).toBe('pending');
    const etag = dav.cards.get('remote-1.vcf')!.etag;
    const r = await api.addressBooks.runSync(bookId);
    expect(r.sync!.last).toMatchObject({ pushed: 1, pulled: 0 });
    expect(dav.log.findLast((l) => l.method === 'PUT')).toMatchObject({ path: `${dav.base}remote-1.vcf`, ifMatch: etag });
    const card = dav.cards.get('remote-1.vcf')!.card;
    expect(card).toContain('TITLE:Leiter Einkauf');
    expect(card).toContain('UID:remote-uid-1');
    expect(card).toContain('NOTE:Nur in Stalwart');
    expect(card).toContain('PHOTO:data:image/png;base64,iVBORw0KGgo=');

    }
    // ---- Änderung in Stalwart wird übernommen, CMX-eigene Felder bleiben
    {
    const beat = await api.contacts.get(ids.beat);
    await api.contacts.save({ id: beat.id, expectedVersion: beat.version, data: { ...strip(beat), customerNumber: 'K-2002' } });
    await api.addressBooks.runSync(bookId); // nur CMX-Feld geändert → nichts zu übertragen
    expect((await api.contacts.get(ids.beat)).sync!.state).toBe('synced'); // und gilt danach als abgeglichen
    const card = dav.cards.get('remote-1.vcf')!.card.replace(/^(EMAIL[^\r\n]*)$/m, '$1\r\nTEL;TYPE=cell:+41 79 555 00 11');
    dav.put('remote-1.vcf', card);
    expect((await api.addressBooks.runSync(bookId)).sync!.last).toMatchObject({ pulled: 1, pushed: 0 });
    const after = await api.contacts.get(ids.beat);
    expect(after.persons[0]!.channels.map((c) => [c.type, c.value])).toEqual(expect.arrayContaining([['mobile', '+41 79 555 00 11'], ['email', 'beat@example.invalid']]));
    expect(after.customerNumber).toBe('K-2002');
    expect(after.persons[0]!.jobTitle).toBe('Leiter Einkauf');

    }
    // ---- beidseitig unterschiedlich geändert → Konflikt, nichts wird überschrieben; Entscheid „Stalwart“
    {
    const anna = await api.contacts.get(ids.anna);
    await api.contacts.save({ id: anna.id, expectedVersion: anna.version, data: { ...strip(anna), lastName: 'Muster-CMX', displayName: '' } });
    const href = `${ids.anna}.vcf`;
    const remote = dav.cards.get(href)!.card.replace(/^FN:.*$/m, 'FN:Anna Muster-Stalwart').replace(/^N:.*$/m, 'N:Muster-Stalwart;Anna;;;');
    dav.put(href, remote);
    const r = await api.addressBooks.runSync(bookId);
    expect(r.sync).toMatchObject({ conflicts: 1 });
    const c = await api.contacts.get(ids.anna);
    expect(c.lastName).toBe('Muster-CMX');
    expect(c.sync).toMatchObject({ state: 'conflict', conflict: { kind: 'changed', local: { name: 'Anna Muster-CMX' }, remote: { name: 'Anna Muster-Stalwart' } } });
    expect(dav.cards.get(href)!.card).toContain('FN:Anna Muster-Stalwart');
    // weiterer Lauf ändert nichts
    await api.addressBooks.runSync(bookId);
    expect(dav.cards.get(href)!.card).toContain('FN:Anna Muster-Stalwart');
    const out = await api.addressBooks.resolveConflict(ids.anna, 'remote');
    expect(out).toMatchObject({ lastName: 'Muster-Stalwart', sync: { state: 'synced', conflict: null } });
    expect((await err(api.addressBooks.resolveConflict(ids.anna, 'remote'))).code).toBe('not_found');

    }
    // ---- Entscheid „CMX behalten“ überträgt den CMX-Stand
    {
    const anna = await api.contacts.get(ids.anna);
    await api.contacts.save({ id: anna.id, expectedVersion: anna.version, data: { ...strip(anna), lastName: 'Muster-Neu', displayName: '' } });
    const href = `${ids.anna}.vcf`;
    dav.put(href, dav.cards.get(href)!.card.replace(/^FN:.*$/m, 'FN:Anna Anders').replace(/^N:.*$/m, 'N:Anders;Anna;;;'));
    await api.addressBooks.runSync(bookId);
    expect((await api.contacts.get(ids.anna)).sync!.state).toBe('conflict');
    const out = await api.addressBooks.resolveConflict(ids.anna, 'local');
    expect(out!.sync!.state).toBe('synced');
    expect(dav.cards.get(href)!.card).toContain('FN:Anna Muster-Neu');

    }
    // ---- Löschungen: Stalwart → Papierkorb, CMX → Karte gelöscht; ungültige Karten werden gezählt
    {
    dav.remove('remote-1.vcf');
    expect((await api.addressBooks.runSync(bookId)).sync!.last).toMatchObject({ deleted: 1 });
    expect((await api.contacts.get(ids.beat)).deletedAt).not.toBeNull();
    const anna = await api.contacts.get(ids.anna);
    await api.contacts.remove(anna.id, anna.version);
    expect((await api.addressBooks.runSync(bookId)).sync!.last).toMatchObject({ deleted: 1 });
    expect(dav.cards.has(`${ids.anna}.vcf`)).toBe(false);
    expect(dav.log.findLast((l) => l.method === 'DELETE')!.ifMatch).toBeTruthy();
    // Wiederherstellen legt die Karte neu an
    await api.contacts.restore(anna.id);
    expect((await api.addressBooks.runSync(bookId)).sync!.last).toMatchObject({ pushed: 1 });
    expect(hrefOf(ids.anna)).toBeTruthy();
    dav.put('kaputt.vcf', 'BEGIN:VCARD\nVERSION:4.0\nEND:VCARD\n');
    const r = await api.addressBooks.runSync(bookId);
    expect(r.sync).toMatchObject({ state: 'ok' });
    expect(r.sync!.last).toMatchObject({ failed: 1 });

    }
    // ---- falsches Passwort → Fehlerzustand mit verständlicher Meldung, lokale Bearbeitung bleibt möglich
    {
    dav.password = 'geändert';
    const r = await api.addressBooks.runSync(bookId);
    expect(r.sync).toMatchObject({ state: 'error', error: expect.stringContaining('Anmeldung abgelehnt') });
    expect((await api.addressBooks.testSync(bookId)).ok).toBe(false);
    const anna = await api.contacts.get(ids.anna);
    expect((await api.contacts.save({ id: anna.id, expectedVersion: anna.version, data: { ...strip(anna), customerNumber: 'K-offline' } })).customerNumber).toBe('K-offline');
    dav.password = 'app-passwort';
    // Abgleich entfernen: Bindungen weg, Kontakte bleiben
    const b = await api.addressBooks.saveSync(bookId, { enabled: false, url: '', username: '', password: '' });
    expect(b.sync).toBeNull();
    expect((await api.contacts.get(ids.anna)).sync ?? null).toBeNull();
    }
    // ---- ohne Abgleich in CMX gelöscht, danach neu eingerichtet: die Karte in Stalwart bringt den Kontakt nicht zurück (Regel 143)
    {
    const anna = await api.contacts.get(ids.anna);
    await api.contacts.remove(anna.id, anna.version);
    await api.addressBooks.saveSync(bookId, { enabled: true, url: dav.url, username: 'anna@example.invalid', password: 'app-passwort' });
    const mails = async () => (await srv.db.query("SELECT count(*)::int AS n FROM contact WHERE deleted_at IS NULL AND last_name = $1", [anna.lastName])).rows[0].n as number;
    const n = await mails();
    expect((await api.addressBooks.runSync(bookId)).sync).toMatchObject({ state: 'ok' });
    expect(await mails()).toBe(n);
    await srv.db.query('DELETE FROM contact WHERE id = $1', [ids.anna]); // Papierkorb geleert
    await api.addressBooks.runSync(bookId);
    expect(await mails()).toBe(n);
    }
    delete process.env.CMX_DAV_ALLOW_HTTP;
    await dav.close();
  }, 120_000);
});
