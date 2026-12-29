import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, SITESCAN_POINTS, type SitescanAnswers, type SitescanInput } from '@cmx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { senderHooks } from '../../apps/server/src/mail/senders';
import type { MailMessage } from '../../apps/server/src/mail/smtp';
import { netscanHooks } from '../../apps/server/src/netscan/create';
import { closeSitescansAtStart, sitescanHooks } from '../../apps/server/src/sitescan/scan';
import { startFakeOllama } from './fake-ollama';
import { startFakeSmsly } from './fake-smsly';
import { Client, startServer } from './helpers';

/** SiteScan (28.12.2026, Regel 160): scannen, Punkte bestätigen, Bericht senden, verrechnen, vorher und nachher */
const ARTICLE = '00000000-0004-4000-8000-000000000001';
const closers: (() => unknown)[] = [];
afterEach(async () => {
  await sitescanHooks.done;
  sitescanHooks.measure = undefined;
  sitescanHooks.done = undefined;
  netscanHooks.pdf = undefined;
  delete senderHooks.transport;
  while (closers.length) await closers.pop()!();
});

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return `${e.code}: ${e.message} ${e.fieldErrors.map((f) => f.field).join()}`;
    throw e;
  }
  return 'ok';
};
const MEASURED = {
  url: 'https://www.muster.example/',
  measures: {
    phone: { scores: { performance: 41.6, accessibility: 90, bestPractices: 100, seo: 80 }, metrics: { fcp: 2100.4, lcp: 5200, tbt: 410, cls: 0.123, si: 5100 } },
    // Unsinn aus dem Dienst wird verworfen
    desktop: { scores: { performance: 88, accessibility: 190, bestPractices: 'x', seo: 80 }, metrics: { fcp: -1, lcp: 1500, tbt: 0, cls: 1e9 } },
  },
  trackers: ['Google Analytics'],
  findings: [
    { area: 'seo', ok: true, title: 'Titel', detail: '«<b>Muster</b>»' },
    { area: 'hint', ok: false, title: 'Bilder verkleinern', detail: '' },
  ],
  reading: { firstScreen: 'Frisches Brot aus Musterdorf', pages: [{ path: '/', title: 'Muster', text: 'Frisches Brot aus Musterdorf. Rückenservice für Firmen.' }], order: 'Formular auf /kontakt' },
};
const answers = (no: string[] = []) => Object.fromEntries(SITESCAN_POINTS.map((p) => [p.key, !no.includes(p.key)])) as SitescanAnswers;

async function setup(ai?: string) {
  const mails: MailMessage[] = [];
  const pdfs: string[] = [];
  const seen: string[] = [];
  senderHooks.transport = async (_c, m) => void mails.push(m);
  netscanHooks.pdf = async (html) => (pdfs.push(html), Buffer.from(`%PDF-1.4 bericht ${pdfs.length}`));
  sitescanHooks.measure = async (address) => (seen.push(address), MEASURED);
  const sms = await startFakeSmsly();
  const s = await startServer({ smslyUrl: sms.url });
  const ollama = ai ? await startFakeOllama(ai) : null;
  if (ollama) {
    closers.push(() => ollama.close());
    s.config.ai = { url: ollama.url, model: ai!, digest: ollama.digest, token: '' };
  }
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
  await api.mail.saveSettings({ smtpHost: 'smtp.example.ch', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'it@example.ch', fromName: 'IT Muster', smtpUser: 'it', password: 'x-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
  const contact = await api.contacts.save({ data: { ...emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID), companyName: 'Muster <i>AG</i>', displayName: 'Muster <i>AG</i>' } });
  await s.db.query("INSERT INTO contact_channel (id, contact_id, position, type, value, is_default) VALUES (gen_random_uuid(), $1, 0, 'email', 'info@kunde.example', true), (gen_random_uuid(), $1, 1, 'mobile', '+41791234567', true)", [contact.id]);
  const variant = (await api.articles.get(ARTICLE)).variants[0]!.id;
  const input = (o: Partial<SitescanInput> = {}): SitescanInput => ({ contactId: contact.id, address: 'https://www.Muster.example/', articleId: ARTICLE, variantId: variant, responsibleUserId: null, notes: [], ...o });
  const scan = async (id: string) => {
    await api.sitescans.start(id);
    await sitescanHooks.done;
    return api.sitescans.status(id);
  };
  return { s, c, api, sms, mails, pdfs, seen, ollama, contact, input, scan };
}

describe('SiteScan', () => {
  it('speichert die Adresse sauber und verlangt Kontakt und Webadresse', async () => {
    const x = await setup();
    const r = await x.api.sitescans.save({ data: x.input() });
    expect(r).toMatchObject({ address: 'www.muster.example', state: 'new', score: null, customer: 'Muster <i>AG</i>' });
    expect(await code(x.api.sitescans.save({ data: x.input({ contactId: null }) }))).toMatch(/contactId/);
    for (const bad of ['', 'muster', 'http://127.0.0.1/', 'http://localhost', 'https://muster.example:8443', 'ftp://muster.example', 'https://a:b@muster.example']) expect(await code(x.api.sitescans.save({ data: x.input({ address: bad }) })), bad).toMatch(/address/);
    const m = new Client(x.s.url);
    await m.login('member');
    expect(await code(m.api().sitescans.start(r.id))).toMatch(/^forbidden/);
    expect((await m.api().sitescans.list({ page: 1, pageSize: 10 } as never)).items).toHaveLength(0);
  });

  it('schlägt ohne KI nur vor, was sicher ist, und macht den Bericht erst nach dem Bestätigen', async () => {
    const x = await setup();
    const r = await x.api.sitescans.save({ data: x.input() });
    const now = await x.scan(r.id);
    expect(x.seen).toEqual(['www.muster.example']);
    expect(now).toMatchObject({ state: 'review', report: null, previous: null, result: { url: 'https://www.muster.example/', ai: false, measures: {
      phone: { scores: { performance: 42, accessibility: 90, bestPractices: 100, seo: 80 }, metrics: { fcp: 2100, lcp: 5200, tbt: 410, cls: 0.123, si: 5100 } },
      desktop: { scores: { performance: 88, accessibility: null, bestPractices: null, seo: 80 }, metrics: { fcp: null, lcp: 1500, tbt: 0, cls: null, si: null } },
    }, trackers: ['Google Analytics'] } });
    expect(Object.fromEntries(now.result!.points.map((p) => [p.key, p.suggested]))).toEqual({ what: null, who: null, order: true, price: false, gift: false, giftShown: false, offer: null, nextShown: null });
    expect(now.result!.improvements.length).toBeGreaterThan(0);
    // die Texte der Website bleiben nirgends liegen
    expect(JSON.stringify((await x.s.db.query('SELECT * FROM site_scan')).rows)).not.toContain('Rückenservice');
    expect(await code(x.api.sitescans.send(r.id, 'email', 'info@kunde.example'))).toMatch(/^validation: .*bestätigen/);
    expect(await code(x.api.sitescans.createReceipt(r.id))).toMatch(/^validation/);

    const { what: _w, ...some } = answers();
    expect(await code(x.api.sitescans.confirm(r.id, { answers: some as SitescanAnswers, improvements: [] }))).toMatch(/alle acht Punkte/);
    expect(await code(x.api.sitescans.confirm(r.id, { answers: answers(), improvements: ['1', '2', '3', '4'] }))).toMatch(/^validation/);
    const done = await x.api.sitescans.confirm(r.id, { answers: answers(['price', 'gift']), improvements: ['Preise <script> nennen'] });
    expect(done).toMatchObject({ state: 'done', report: { name: expect.stringMatching(/^Website-Check www\.muster\.example \d{4}-\d\d-\d\d\.pdf$/) }, log: [{ text: 'Punkte bestätigt, Bericht erstellt: 6 von 8 Punkten' }, {}, {}] });
    expect(await x.api.sitescans.get(r.id)).toMatchObject({ state: 'done', score: 6 });
    expect(x.pdfs[0]).toContain('6 von 8');
    expect(x.pdfs[0]).toContain('Muster &lt;i&gt;AG&lt;/i&gt;');
    expect(x.pdfs[0]).toContain('Preise &lt;script&gt; nennen');
    expect(x.pdfs[0]).toContain('&lt;b&gt;Muster&lt;/b&gt;');
    expect(x.pdfs[0]).not.toMatch(/Lighthouse|<script>/i);
    // korrigieren ersetzt den Bericht
    const again = await x.api.sitescans.confirm(r.id, { answers: answers(['price']), improvements: [] });
    expect(again.report!.id).not.toBe(done.report!.id);
    expect((await x.s.db.query("SELECT count(*)::int AS n FROM file WHERE name LIKE 'Website-Check%' AND deleted_at IS NULL")).rows[0].n).toBe(1);
    // abgeschlossen: weder neu scannen noch Adresse oder Kunde tauschen
    expect(await code(x.api.sitescans.start(r.id))).toMatch(/^conflict/);
    const rec = await x.api.sitescans.get(r.id);
    expect(await code(x.api.sitescans.save({ id: r.id, expectedVersion: rec.version, data: x.input({ address: 'andere.example' }) }))).toMatch(/address/);
  });

  it('lässt die KI vorschlagen und glaubt ein Ja nur mit Textstelle', async () => {
    const x = await setup('qwen2.5:7b');
    x.ollama!.answer = (r: Record<string, unknown>) => {
      const q = JSON.stringify(r.messages);
      return JSON.stringify(q.includes('was die Firma macht?') ? { zitat: 'Frisches Brot', ja: true } : q.includes('für wen das Angebot') ? { zitat: 'Bäckerei in Zürich', ja: true } : { zitat: '', ja: false });
    };
    const now = await x.scan((await x.api.sitescans.save({ data: x.input() })).id);
    const p = Object.fromEntries(now.result!.points.map((y) => [y.key, y]));
    expect(now.result!.ai).toBe(true);
    expect(p.what).toMatchObject({ suggested: true, quote: 'Frisches Brot' });
    // erfundene Stelle: offen lassen
    expect(p.who).toMatchObject({ suggested: null, quote: '' });
    expect(p.offer).toMatchObject({ suggested: false });
  });

  it('schickt den Bericht als Link für 14 Tage, zählt Aufrufe und erstellt die Rechnung als Entwurf', async () => {
    const x = await setup();
    const r = await x.api.sitescans.save({ data: x.input() });
    await x.scan(r.id);
    await x.api.sitescans.confirm(r.id, { answers: answers(), improvements: [] });
    expect(await code(x.api.sitescans.send(r.id, 'email', 'boese@fremd.example'))).toMatch(/^validation/);
    await x.api.sitescans.send(r.id, 'email', 'info@kunde.example');
    await x.api.sitescans.send(r.id, 'sms', '+41791234567');
    const url = /https?:\S+\/netscan\/ergebnis\/[0-9a-f-]{36}/.exec(x.mails[0]!.text)![0];
    expect(x.mails[0]!.subject).toBe('Ergebnis des Website-Checks www.muster.example');
    expect(x.sms.sent[0]!.message).toContain(url);
    const pub = (p = '') => fetch(`${x.s.url}${new URL(url).pathname}${p}`);
    expect(await (await pub()).text()).toContain('Dein Website-Check ist fertig');
    const pdf = await pub('/pdf');
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(await pdf.text()).toContain('%PDF-1.4 bericht 1');
    await pub('/pdf');
    expect((await x.api.sitescans.status(r.id)).log.filter((l) => l.text === 'Bericht heruntergeladen (PDF)')).toHaveLength(1);
    const b = await x.api.sitescans.createReceipt(r.id);
    const receipt = await x.api.receipts.get(b.id);
    expect(receipt).toMatchObject({ status: 'draft', contactId: x.contact.id });
    expect(JSON.stringify(receipt.positions)).toContain(url);
    expect(await code(x.api.sitescans.createReceipt(r.id))).toMatch(/^conflict/);
    await x.s.db.query("UPDATE site_scan SET result_expires_at = now() - interval '1 minute'");
    expect((await pub()).status).toBe(404);
    expect(await code(x.api.sitescans.send(r.id, 'email', 'info@kunde.example'))).toMatch(/^conflict/);
  });

  it('dupliziert für einen zweiten Scan und zeigt vorher und nachher', async () => {
    const x = await setup();
    const a = await x.api.sitescans.save({ data: x.input({ notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-28', time: '', text: 'Intern' }] }) });
    await x.scan(a.id);
    await x.api.sitescans.confirm(a.id, { answers: answers(['what', 'who', 'gift', 'giftShown']), improvements: [] });
    const b = await x.api.sitescans.duplicate(a.id);
    expect(b).toMatchObject({ address: 'www.muster.example', articleId: ARTICLE, state: 'new', score: null, scannedAt: null });
    expect((await x.api.sitescans.get(b.id)).notes ?? []).toHaveLength(0);
    // mit und ohne www. ist es dieselbe Website
    const rec = await x.api.sitescans.get(b.id);
    await x.api.sitescans.save({ id: b.id, expectedVersion: rec.version, data: x.input({ address: 'muster.example' }) });
    expect((await x.scan(b.id)).previous).toMatchObject({ score: 4, performance: 42, seo: 80 });
    await x.api.sitescans.confirm(b.id, { answers: answers(), improvements: [] });
    expect(x.pdfs[1]).toContain('Vorher und nachher');
    // der ältere Scan vergleicht sich nicht mit dem neueren
    expect((await x.api.sitescans.status(a.id)).previous).toBeNull();
  });

  it('nennt Fehler, läuft nur einmal zugleich und räumt nach einem Neustart auf', async () => {
    const x = await setup();
    const a = await x.api.sitescans.save({ data: x.input() });
    const b = await x.api.sitescans.save({ data: x.input({ address: 'andere.example' }) });
    sitescanHooks.measure = async () => { throw new ApiError('validation', 'Die Website ist nicht erreichbar.'); };
    expect(await x.scan(a.id)).toMatchObject({ state: 'failed', error: 'Die Website ist nicht erreichbar.' });
    sitescanHooks.measure = async () => ({ url: 'javascript:alert(1)' });
    expect(await x.scan(a.id)).toMatchObject({ state: 'failed', error: expect.stringContaining('keine gültige Antwort') });
    let release: (v: unknown) => void = () => undefined;
    sitescanHooks.measure = () => new Promise((ok) => (release = ok));
    expect((await x.api.sitescans.start(a.id)).state).toBe('running');
    expect(await code(x.api.sitescans.start(a.id))).toMatch(/^conflict/);
    expect(await code(x.api.sitescans.start(b.id))).toMatch(/^conflict: Es läuft bereits/);
    await closeSitescansAtStart(x.s.db);
    release(MEASURED);
    await sitescanHooks.done;
    expect(await x.api.sitescans.status(a.id)).toMatchObject({ state: 'failed', error: expect.stringContaining('Neustart') });
    // ohne den eigenen Dienst startet nichts
    sitescanHooks.measure = undefined;
    expect(await code(x.api.sitescans.start(a.id))).toMatch(/^unavailable: .*nicht eingerichtet/);
  });
});
