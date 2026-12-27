/**
 * Formulare auf Astro-Websites (Regel 90, Reiny 20.12.2026). Astro-Websites sind rein statisch; ein Formular schickt
 * deshalb an forms.<Domain>/f/<Schlüssel> (Caddy leitet nur diesen Pfad an /api/v1/forms/<Schlüssel> weiter). CMX sendet
 * den Inhalt als E-Mail an die Empfänger der Website – über das eigene Absender-Postfach der Website in Stalwart
 * (Standard, wie WordPress, Regel 81) oder einen eigenen SMTP-Server. Kein Ticket, keine Ablage der Einsendungen.
 *
 * Spamschutz ohne fremden Dienst: Annahme nur von den Domains der Website (Live und Temp-Domain, Origin bzw. Referer),
 * unsichtbares Fallenfeld „_falle“, Mindestzeit über „_t“ (Millisekunden seit dem Laden der Seite, setzt ein kleines Skript beim
 * Absenden – unabhängig von der Uhr des Besuchers; fehlt er oder sind es weniger als 3 Sekunden, wird nichts gesendet) und höchstens 5 Einsendungen je IP in 10 Minuten.
 */
import { regionTimeZone, ApiError, isEmail, websiteFormsIssues, type WebsiteForms, type WebsiteFormsInput } from '@cmx/contracts';
import { randomBytes } from 'node:crypto';
import { audit } from '../audit';
import { decField, encField, type KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { RawResponse, readBody, type Req } from '../http/http';
import { ensureSiteMailbox, loadMailProvision, removeSiteMailbox, siteMailboxLocal, type MailProvisionConfig } from '../mail/provision';
import { sendMail, type MailMessage, type SmtpConfig } from '../mail/smtp';

/** Testersatz: Versand, Mailserver und Postfach */
export const formHooks: {
  transport?: (cfg: SmtpConfig, msg: MailMessage) => Promise<unknown>;
  mailProvision?: () => Promise<MailProvisionConfig | null>;
  applyWordPress?: (db: Db, config: ServerConfig, instanceId: string, env: Record<string, string>) => Promise<{ ok: boolean; message: string }>;
  ensureMailbox?: (local: string) => Promise<{ address: string; password: string }>;
} = {};

export const FORM_KEY_RE = /^[A-Za-z0-9_-]{20,64}$/;
const MIN_FILL_MS = 3000;
const MAX_FILL_MS = 24 * 3600_000;
const RATE_MAX = 5;
const RATE_WINDOW_MS = 10 * 60_000;
const MAX_BODY = 64 * 1024;
const MAX_FIELDS = 30;
const MAX_VALUE = 5000;

const mailProvision = (config: ServerConfig) => (formHooks.mailProvision ? formHooks.mailProvision() : loadMailProvision(config.mailProvisionFile ?? undefined));

/* ------------------------------------------------------------------------------------------- Einstellungen */
/** Art der Instanz: Astro-Website (mit Website-Zeile) oder WordPress; sonst „nicht gefunden“ */
export async function formKindOf(q: Queryable, instanceId: string): Promise<{ kind: 'astro' | 'wordpress'; name: string; domain: string }> {
  const i = (await q.query("SELECT i.name, i.domain, i.application, coalesce(w.kind = 'astro', false) AS site FROM instance i LEFT JOIN website w ON w.instance_id = i.id WHERE i.id = $1 AND i.deleted_at IS NULL", [instanceId])).rows[0];
  if (i?.site) return { kind: 'astro', name: i.name, domain: i.domain };
  if (i && /^\s*wordpress\b/i.test(String(i.application))) return { kind: 'wordpress', name: i.name, domain: i.domain };
  throw new ApiError('not_found', 'Website nicht gefunden.');
}
async function rowOf(q: Queryable, instanceId: string, lock = false) {
  const k = await formKindOf(q, instanceId);
  // Zeile beim ersten Bedarf (Instanzen von vor Regel 91 haben noch keine)
  await q.query('INSERT INTO website_form (instance_id, form_key) VALUES ($1, $2) ON CONFLICT (instance_id) DO NOTHING', [instanceId, randomBytes(18).toString('base64url')]);
  const r = (await q.query(`SELECT * FROM website_form WHERE instance_id = $1${lock ? ' FOR UPDATE' : ''}`, [instanceId])).rows[0] as FormRow;
  return Object.assign(r, { kind: k.kind, instance_name: k.name, instance_domain: k.domain });
}
interface FormRow {
  instance_id: string;
  form_key: string;
  mode: 'stalwart' | 'custom';
  smtp_host: string;
  smtp_port: number;
  smtp_tls: 'starttls' | 'smtps';
  smtp_user: string;
  smtp_password: Buffer | null;
  from_address: string;
  mailbox_address: string | null;
  mailbox_password: Buffer | null;
  recipients: string[];
  version: number;
  from_name: string;
  kind?: 'astro' | 'wordpress';
  instance_name?: string;
  instance_domain?: string;
}

function dto(r: FormRow, config: ServerConfig, mailServer: boolean): WebsiteForms {
  return {
    kind: r.kind ?? 'astro',
    endpoint: r.kind === 'astro' && config.formsOrigin ? `${config.formsOrigin}/f/${r.form_key}` : null,
    mode: r.mode,
    mailbox: r.mailbox_address,
    mailServer,
    smtpHost: r.smtp_host,
    smtpPort: r.smtp_port,
    smtpTls: r.smtp_tls,
    smtpUser: r.smtp_user,
    passwordConfigured: !!r.smtp_password,
    fromAddress: r.from_address,
    fromName: r.from_name,
    recipients: [...r.recipients],
    version: r.version,
  };
}

export async function loadForms(db: Db, config: ServerConfig, instanceId: string): Promise<WebsiteForms> {
  const r = await rowOf(db, instanceId);
  return dto(r, config, !!(await mailProvision(config).catch(() => null)));
}

export async function saveForms(db: Db, config: ServerConfig, keys: KeyRing, actor: Actor, instanceId: string, input: WebsiteFormsInput, apply = true): Promise<WebsiteForms> {
  const clean: WebsiteFormsInput = {
    ...input,
    smtpHost: input.smtpHost.trim().toLowerCase(),
    smtpUser: input.smtpUser.trim(),
    fromAddress: input.fromAddress.trim(),
    fromName: input.fromName.trim(),
    recipients: input.recipients.map((x) => x.trim()).filter(Boolean),
    password: input.password ? input.password : undefined,
  };
  const cur = await rowOf(db, instanceId);
  const wp = cur.kind === 'wordpress';
  const errs = websiteFormsIssues(clean, !wp);
  // WordPress: der Weiterleiter auf dem Hosting-Server kennt nur die Mail-Ports 465 und 587
  if (wp && clean.mode === 'custom' && clean.smtpPort !== 465 && clean.smtpPort !== 587) errs.push({ field: 'smtpPort', message: 'Für WordPress Port 465 oder 587.' });
  if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
  if (!keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  if (cur.version !== clean.expectedVersion) throw new ApiError('conflict', 'Die Formular-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
  // Absender-Postfach in Stalwart beim ersten Speichern anlegen (ausserhalb der Transaktion: Netzwerk)
  let mailbox: { address: string; password: string } | null = null;
  const mail = await mailProvision(config).catch(() => null);
  if (clean.mode === 'stalwart' && !cur.mailbox_address) {
    if (!mail) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'mode', message: 'Kein Mailserver (Stalwart) eingerichtet – eigenen SMTP-Server wählen.' }]);
    mailbox = await createMailbox(mail, cur.instance_domain!, wp);
  }
  const key = keys.sharedKey();
  const saved = await withTx(db, async (tx) => {
    const r = await rowOf(tx, instanceId, true);
    if (r.version !== clean.expectedVersion) throw new ApiError('conflict', 'Die Formular-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
    await tx.query(
      `UPDATE website_form SET mode = $2, smtp_host = $3, smtp_port = $4, smtp_tls = $5, smtp_user = $6, smtp_password = coalesce($7, smtp_password),
              from_address = $8, recipients = $9, mailbox_address = coalesce($10, mailbox_address), mailbox_password = coalesce($11, mailbox_password), from_name = $12,
              version = version + 1, updated_at = now() WHERE instance_id = $1`,
      [
        instanceId,
        clean.mode,
        clean.smtpHost,
        clean.smtpPort,
        clean.smtpTls,
        clean.smtpUser,
        clean.password ? encField(key, 'website_form', 'smtp_password', instanceId, clean.password) : null,
        clean.fromAddress,
        clean.recipients,
        mailbox?.address ?? null,
        mailbox ? encField(key, 'website_form', 'mailbox_password', instanceId, mailbox.password) : null,
        clean.fromName,
      ],
    );
    await audit(tx, actor, 'instance', instanceId, 'update', `${wp ? 'Mailversand' : 'Formulare'} gespeichert (${clean.mode === 'stalwart' ? 'Absender-Postfach' : `SMTP ${clean.smtpHost}`}, ${clean.recipients.length} Empfänger)${mailbox ? `; Absender-Postfach ${mailbox.address} angelegt` : ''}`);
    return dto(await rowOf(tx, instanceId), config, !!mail);
  });
  // WordPress: Zugangsdaten gleich auf den Server übernehmen (wp_mail sendet damit, ohne SMTP-Plugin)
  if (wp && apply) saved.applied = await applyToWordPress(db, config, keys, actor, instanceId);
  return saved;
}

async function createMailbox(mail: MailProvisionConfig, domain: string, wp: boolean): Promise<{ address: string; password: string }> {
  try {
    return formHooks.ensureMailbox ? await formHooks.ensureMailbox(siteMailboxLocal(domain)) : await ensureSiteMailbox(mail, siteMailboxLocal(domain), `${wp ? 'WordPress' : 'Formulare'} ${domain}`);
  } catch (e) {
    throw new ApiError('unavailable', `Absender-Postfach nicht angelegt: ${(e as Error).message}`.slice(0, 300));
  }
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

/**
 * Werte für cmx-wp setup (SMTP_*) aus dem Versandweg der Instanz. Beim Absender-Postfach legt CMX es an, falls noch
 * keines gespeichert ist (z. B. WordPress von vor Regel 91: dessen Kennwort kennt CMX nicht, das Postfach bekommt ein neues).
 * Leeres Ergebnis = kein Versandweg (ohne Mailserver und ohne eigenen SMTP-Server).
 */
export async function wordPressMailEnv(db: Db, config: ServerConfig, keys: KeyRing, instanceId: string): Promise<Record<string, string>> {
  if (!keys.available) return {};
  let r = await rowOf(db, instanceId);
  const key = keys.sharedKey();
  const name = r.from_name || r.instance_name || r.instance_domain || '';
  if (r.mode === 'custom') {
    if (!r.smtp_host || !r.from_address || !r.smtp_user || !r.smtp_password) return {};
    const pw = decField(key, 'website_form', 'smtp_password', instanceId, r.smtp_password);
    return { SMTP_HOST: r.smtp_host, SMTP_PORT: String(r.smtp_port), SMTP_USER: r.smtp_user, SMTP_PASSWORD_B64: b64(pw), SMTP_FROM: r.from_address, SMTP_FROM_NAME_B64: b64(name.slice(0, 100)) };
  }
  const mail = await mailProvision(config).catch(() => null);
  if (!mail) return {};
  if (!r.mailbox_address || !r.mailbox_password) {
    const m = await createMailbox(mail, r.instance_domain!, true);
    await db.query('UPDATE website_form SET mailbox_address = $2, mailbox_password = $3, updated_at = now() WHERE instance_id = $1', [instanceId, m.address, encField(key, 'website_form', 'mailbox_password', instanceId, m.password)]);
    r = await rowOf(db, instanceId);
  }
  const pw = decField(key, 'website_form', 'mailbox_password', instanceId, r.mailbox_password);
  return { SMTP_HOST: mail.imapHost, SMTP_PORT: '465', SMTP_USER: r.mailbox_address!, SMTP_PASSWORD_B64: b64(pw), SMTP_FROM: r.mailbox_address!, SMTP_FROM_NAME_B64: b64(name.slice(0, 100)) };
}

/** Übernahme auf den Hosting-Server; ohne bereiten Server bleibt es beim Speichern (Einrichten übernimmt es später) */
async function applyToWordPress(db: Db, config: ServerConfig, keys: KeyRing, actor: Actor, instanceId: string): Promise<{ ok: boolean; message: string }> {
  const env = await wordPressMailEnv(db, config, keys, instanceId);
  if (!Object.keys(env).length) return { ok: false, message: 'Kein vollständiger Versandweg – WordPress sendet so nicht.' };
  const run = formHooks.applyWordPress ?? (await import('../wordpress/setup')).wpApplyMail;
  const res = await run(db, config, instanceId, env);
  await audit(db, actor, 'instance', instanceId, 'update', `Mailversand auf WordPress übernommen: ${res.message}`.slice(0, 300));
  return res;
}

/** Versandweg einer Website; null = nicht vollständig eingerichtet */
async function transportOf(config: ServerConfig, keys: KeyRing, r: FormRow, instanceName: string): Promise<{ cfg: SmtpConfig; from: { address: string; name: string } } | null> {
  if (!keys.available) return null;
  const key = keys.sharedKey();
  const name = r.from_name || instanceName;
  if (r.mode === 'stalwart') {
    const mail = await mailProvision(config).catch(() => null);
    if (!mail || !r.mailbox_address || !r.mailbox_password) return null;
    const password = decField(key, 'website_form', 'mailbox_password', r.instance_id, r.mailbox_password);
    return { cfg: { host: mail.imapHost, port: 465, tls: 'smtps', user: r.mailbox_address, password }, from: { address: r.mailbox_address, name } };
  }
  if (!r.smtp_host || !r.from_address) return null;
  const password = r.smtp_password ? decField(key, 'website_form', 'smtp_password', r.instance_id, r.smtp_password) : '';
  return { cfg: { host: r.smtp_host, port: r.smtp_port, tls: r.smtp_tls, user: r.smtp_user, password }, from: { address: r.from_address, name } };
}

async function send(cfg: SmtpConfig, msg: MailMessage) {
  await (formHooks.transport ?? sendMail)(cfg, msg);
}

/**
 * Testmail (Regel 91). Mit draft: die eingegebenen, noch nicht gespeicherten Werte prüfen (leeres Kennwort = gespeichertes);
 * ohne: gespeicherter Versandweg. Astro → an die Empfänger, WordPress → an die angemeldete Person.
 */
export async function testForms(db: Db, config: ServerConfig, keys: KeyRing, actor: Actor, instanceId: string, draft?: Omit<WebsiteFormsInput, 'expectedVersion'>): Promise<{ sentTo: string[] }> {
  let r = await rowOf(db, instanceId);
  const wp = r.kind === 'wordpress';
  if (draft) {
    const clean = { ...draft, smtpHost: draft.smtpHost.trim().toLowerCase(), smtpUser: draft.smtpUser.trim(), fromAddress: draft.fromAddress.trim(), fromName: draft.fromName.trim(), recipients: draft.recipients.map((x) => x.trim()).filter(Boolean) };
    const errs = websiteFormsIssues(clean, !wp);
    if (wp && clean.mode === 'custom' && clean.smtpPort !== 465 && clean.smtpPort !== 587) errs.push({ field: 'smtpPort', message: 'Für WordPress Port 465 oder 587.' });
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    if (clean.mode === 'stalwart' && !r.mailbox_address) throw new ApiError('validation', 'Das Absender-Postfach wird beim Speichern angelegt – zuerst speichern.');
    const pw = clean.password ? (keys.available ? encField(keys.sharedKey(), 'website_form', 'smtp_password', instanceId, clean.password) : null) : r.smtp_password;
    r = { ...r, mode: clean.mode, smtp_host: clean.smtpHost, smtp_port: clean.smtpPort, smtp_tls: clean.smtpTls, smtp_user: clean.smtpUser, smtp_password: pw, from_address: clean.fromAddress, from_name: clean.fromName, recipients: clean.recipients };
  }
  const inst = (await db.query('SELECT name, domain FROM instance WHERE id = $1', [instanceId])).rows[0] as { name: string; domain: string };
  const t = await transportOf(config, keys, r, inst.name);
  const to = wp ? (isEmail(actor.user.email) ? [actor.user.email] : []) : r.recipients;
  if (!t) throw new ApiError('validation', draft ? 'Versandweg unvollständig: SMTP-Server und Absender-E-Mail eintragen.' : 'Zuerst Versandweg speichern.');
  if (!to.length) throw new ApiError('validation', wp ? 'Dein Benutzer hat keine gültige E-Mail-Adresse für die Testmail.' : 'Zuerst mindestens einen Empfänger eintragen.');
  const what = wp ? `Mailversand von WordPress (${inst.domain})` : `Formulare von ${inst.domain}`;
  for (const addr of to) {
    try {
      await send(t.cfg, { from: t.from, to: addr, subject: `Testmail: ${what}`, text: `Diese Testmail zeigt, dass die SMTP-Zugangsdaten für ${what} funktionieren.\n\nGesendet aus CMX One.`, attachments: [] });
    } catch (e) {
      throw new ApiError('unavailable', `Testmail an ${addr} nicht gesendet: ${(e as Error).message}`.slice(0, 300));
    }
  }
  await audit(db, actor, 'instance', instanceId, 'update', `Testmail (${what}) an ${to.join(', ')} gesendet`);
  return { sentTo: [...to] };
}

/** Beim Entfernen der Website vom Server: Absender-Postfach löschen (Fehler nur melden) */
export async function removeFormMailbox(db: Db, config: ServerConfig, instanceId: string): Promise<string | null> {
  const r = (await db.query('SELECT mailbox_address FROM website_form WHERE instance_id = $1', [instanceId])).rows[0];
  if (!r?.mailbox_address) return null;
  const mail = await mailProvision(config);
  // bei WordPress hat es wpRemoveMailbox meist schon gelöscht: dann nur die gespeicherten Zugangsdaten entfernen
  const gone = mail ? await removeSiteMailbox(mail, String(r.mailbox_address).split('@')[0]!) : false;
  await db.query("UPDATE website_form SET mailbox_address = NULL, mailbox_password = NULL, version = version + 1, updated_at = now() WHERE instance_id = $1", [instanceId]);
  return gone ? (r.mailbox_address as string) : null;
}

/* ------------------------------------------------------------------------------------------- Annahme (öffentlich) */
const hits = new Map<string, number[]>();
export const resetFormLimits = () => hits.clear();
function limited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX) return hits.set(ip, list), true;
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k);
  return false;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
function page(status: number, title: string, text: string, back: string | null): RawResponse {
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#1f2937;line-height:1.5}h1{font-size:1.5rem}a{color:#2563eb}</style></head><body><h1>${esc(title)}</h1><p>${esc(text)}</p>${back ? `<p><a href="${esc(back)}">Zurück zur Website</a></p>` : ''}</body></html>`;
  return new RawResponse(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'Cache-Control': 'no-store' }, html);
}

/** Herkunft (https://host) aus Origin bzw. Referer, wenn sie zur Website gehört */
function allowedUrl(raw: string | undefined, domains: string[]): URL | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && domains.includes(u.hostname.toLowerCase())) return u;
  } catch {
    /* ungültig */
  }
  return null;
}

export async function handleFormPost(db: Db, config: ServerConfig, req: Req): Promise<RawResponse> {
  const wantsJson = String(req.raw.headers.accept ?? '').includes('application/json');
  const key = req.params.key ?? '';
  const ip = req.ip ?? '-';
  let cors: Record<string, string> = {};
  const reply = (status: number, title: string, text: string, back: string | null) =>
    wantsJson ? new RawResponse(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors }, JSON.stringify({ ok: status < 300, message: text })) : page(status, title, text, back);

  if (!FORM_KEY_RE.test(key)) return reply(404, 'Formular nicht gefunden', 'Dieses Formular gibt es nicht.', null);
  const r = (await db.query('SELECT f.*, i.name, i.domain FROM website_form f JOIN instance i ON i.id = f.instance_id AND i.deleted_at IS NULL WHERE f.form_key = $1', [key])).rows[0] as (FormRow & { name: string; domain: string }) | undefined;
  if (!r) return reply(404, 'Formular nicht gefunden', 'Dieses Formular gibt es nicht.', null);
  const domains = [
    ...(await db.query('SELECT domain FROM website_domain WHERE instance_id = $1', [r.instance_id])).rows.map((x) => String(x.domain)),
    ...(await db.query('SELECT stage_domain FROM instance_stage WHERE instance_id = $1 AND stage_domain IS NOT NULL', [r.instance_id])).rows.map((x) => String(x.stage_domain)),
  ].map((d) => d.toLowerCase());
  const origin = allowedUrl(req.raw.headers.origin, domains);
  const referer = allowedUrl(req.raw.headers.referer, domains);
  if (!origin && !referer) return reply(403, 'Nicht gesendet', 'Dieses Formular nimmt nur Einsendungen von der eigenen Website an.', null);
  if (origin) cors = { 'Access-Control-Allow-Origin': origin.origin, Vary: 'Origin' };
  const back = referer ? referer.href : `${(origin ?? referer)!.origin}/`;
  if (limited(ip)) return reply(429, 'Zu viele Einsendungen', 'Bitte in einigen Minuten erneut versuchen.', back);

  const ct = String(req.raw.headers['content-type'] ?? '');
  if (!ct.startsWith('application/x-www-form-urlencoded')) return reply(415, 'Nicht gesendet', 'Das Formular muss als normales Formular gesendet werden (ohne Dateien).', back);
  let form: URLSearchParams;
  try {
    form = new URLSearchParams((await readBody(req.raw, MAX_BODY)).toString('utf8'));
  } catch {
    return reply(413, 'Nicht gesendet', 'Die Eingaben sind zu lang.', back);
  }
  const weiter = allowedUrl(form.get('_weiter') ?? undefined, domains);
  const done = () => (!wantsJson && weiter ? new RawResponse(303, { Location: weiter.href, 'Cache-Control': 'no-store' }, null) : reply(200, 'Vielen Dank', 'Ihre Nachricht wurde gesendet.', back));

  // Spam: Fallenfeld gefüllt, Zeitpunkt fehlt oder zu schnell → nichts senden, aber wie Erfolg antworten
  const raw = form.get('_t') ?? '';
  const age = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if ((form.get('_falle') ?? '') !== '' || !(age >= MIN_FILL_MS && age <= MAX_FILL_MS)) return done();

  const fields: [string, string][] = [];
  for (const [k, v] of form) {
    if (k.startsWith('_')) continue;
    if (fields.length >= MAX_FIELDS || k.length > 100 || v.length > MAX_VALUE) return reply(413, 'Nicht gesendet', 'Die Eingaben sind zu lang.', back);
    fields.push([k.replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')]);
  }
  if (!fields.some(([, v]) => v.trim())) return reply(422, 'Nicht gesendet', 'Das Formular war leer.', back);

  const transport = await transportOf(config, req.keys, r, r.name).catch(() => null);
  if (!transport || !r.recipients.length) return reply(503, 'Nicht gesendet', 'Das Formular ist noch nicht eingerichtet. Bitte auf anderem Weg Kontakt aufnehmen.', back);

  const replyTo = fields.find(([k, v]) => /^(e-?mail|mail)$/i.test(k) && isEmail(v.trim()) && /^[\x21-\x7e]+$/.test(v.trim()))?.[1].trim();
  const subjectField = (form.get('_betreff') ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 150);
  const source = referer ? `${referer.host}${referer.pathname}` : origin!.host;
  const when = new Intl.DateTimeFormat('de-CH', { dateStyle: 'medium', timeStyle: 'short', timeZone: regionTimeZone() }).format(new Date());
  const text = [`Eingegangen über das Formular auf ${source} am ${when}.`, '', ...fields.map(([k, v]) => (v.includes('\n') ? `${k}:\n${v}\n` : `${k}: ${v}`))].join('\n');
  const subject = subjectField ? `${subjectField} (${r.domain})` : `Formular von ${source}`;
  try {
    for (const to of r.recipients) await send(transport.cfg, { from: transport.from, to, subject, text, attachments: [], headers: replyTo ? { 'Reply-To': replyTo } : undefined });
  } catch (e) {
    await audit(db, null, 'instance', r.instance_id, 'update', `Formular-Einsendung nicht gesendet: ${(e as Error).message}`.slice(0, 300)).catch(() => undefined);
    return reply(502, 'Nicht gesendet', 'Die Nachricht konnte gerade nicht gesendet werden. Bitte später erneut versuchen.', back);
  }
  return done();
}
