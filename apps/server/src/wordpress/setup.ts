/**
 * WordPress fertig einrichten (20.12.2026, Reiny): „Instanz anlegen, Typ WordPress, Domain angeben“ – CMX macht den Rest.
 *
 * Beim Anlegen (zuerst unter der Temp-Domain) installiert cmx-wp setup WordPress, bevor die Website online geht
 * (Benutzername und Kennwort liegen vorab in den Zugangsdaten, E-Mail = erste CMX-Administration), wendet auf Wunsch die eine WordPress-Vorlage an (Plugins aus wordpress.org
 * und Grundeinstellungen, beides getrennt wählbar; ohne Auswahl bleibt WordPress nackt), schliesst die Temp-Domain für
 * Suchmaschinen aus und richtet den Mailversand über ein eigenes Absender-Postfach in Stalwart ein. Danach die Anmeldung
 * über Pocket ID. Beim ersten Livegang: Suchmaschinen erlaubt, Mailweg und Pocket-ID-Client für die Live-Domain.
 * Passwörter erscheinen nie in Protokoll, Audit oder Fehlermeldung.
 */
import { ApiError, DEFAULT_WP_TEMPLATE, WP_SLUG_RE, wpTemplateIssues, type WpPluginHit, type WpSetupChoice, type WpTemplate } from '@cmx/contracts';
import { randomBytes, randomInt } from 'node:crypto';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { credentials } from '../entities';
import { decField, encField, KeyRing } from '../auth/keys';
import { loadMailProvision, removeSiteMailbox, siteMailboxLocal } from '../mail/provision';
import { wordPressMailEnv } from '../websites/forms';
import { wpLogin } from './login';
import { reasonText, wpLong, wpTarget, type StepSink } from './remote';

/** Testersatz: Abfrage des Plugin-Verzeichnisses */
export const wpSetupHooks: { fetch?: typeof fetch } = {};

/* ------------------------------------------------------------------------------------------- Vorlage */
export async function loadWpTemplate(q: Queryable): Promise<WpTemplate> {
  const raw = (await q.query("SELECT value FROM system_setting WHERE key = 'wp_template'")).rows[0]?.value as string | undefined;
  if (raw) {
    try {
      const v = JSON.parse(raw);
      if (!wpTemplateIssues(v).length) return { plugins: v.plugins.map((p: { slug: string; name: string }) => ({ slug: p.slug, name: p.name })), settings: { ...v.settings } };
    } catch {
      /* ungültig → Vorgabe */
    }
  }
  return structuredClone(DEFAULT_WP_TEMPLATE);
}

export async function saveWpTemplate(db: Db, actor: Actor, input: unknown): Promise<WpTemplate> {
  const issues = wpTemplateIssues(input);
  if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
  const t = input as WpTemplate;
  const value: WpTemplate = {
    plugins: t.plugins.map((p) => ({ slug: p.slug, name: p.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) || p.slug })),
    settings: { locale: t.settings.locale, timezone: t.settings.timezone, startOfWeek: t.settings.startOfWeek, uploadsByMonth: t.settings.uploadsByMonth, dateFormat: t.settings.dateFormat, timeFormat: t.settings.timeFormat },
  };
  await db.query("INSERT INTO system_setting (key, value) VALUES ('wp_template', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);
  await audit(db, actor, 'settings', 'system', 'update', `WordPress-Vorlage gespeichert (${value.plugins.length} Plugins)`);
  return value;
}

const decode = (s: string) => s.replace(/&#0?39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8211;/g, '–').replace(/&#8217;/g, '’');

/** Plugins im offiziellen Verzeichnis suchen (api.wordpress.org, ohne Schlüssel) */
export async function searchPlugins(query: string): Promise<WpPluginHit[]> {
  const q = query.trim().slice(0, 100);
  if (q.length < 2) return [];
  const url = `https://api.wordpress.org/plugins/info/1.2/?action=query_plugins&request[search]=${encodeURIComponent(q)}&request[per_page]=12&request[fields][short_description]=0&request[fields][description]=0&request[fields][sections]=0&request[fields][icons]=0`;
  let body: { plugins?: { slug?: string; name?: string; version?: string; active_installs?: number }[] };
  try {
    const res = await (wpSetupHooks.fetch ?? fetch)(url, { redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    body = (await res.json()) as typeof body;
  } catch {
    throw new ApiError('unavailable', 'Das Plugin-Verzeichnis von wordpress.org ist nicht erreichbar.');
  }
  return (body.plugins ?? [])
    .filter((p) => typeof p.slug === 'string' && WP_SLUG_RE.test(p.slug))
    .map((p) => ({ slug: p.slug!, name: decode(String(p.name ?? p.slug)).slice(0, 200), version: String(p.version ?? '').slice(0, 40), activeInstalls: Number.isFinite(p.active_installs) ? Number(p.active_installs) : 0 }));
}

/* ------------------------------------------------------------------------------------------- Einrichten */
const b64 = (s: string) => Buffer.from(s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100), 'utf8').toString('base64');

async function firstAdminEmail(db: Db): Promise<string | null> {
  const r = (await db.query("SELECT email FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 20")).rows.map((x) => String(x.email));
  return r.find((e) => /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e)) ?? null;
}

/** Versandweg der Instanz (Regel 91: Absender-Postfach in Stalwart oder SMTP-Zugang des Kunden); leer = WordPress sendet nicht */
async function mailAccess(db: Db, config: ServerConfig, instanceId: string, onStep: StepSink): Promise<Record<string, string>> {
  try {
    const env = await wordPressMailEnv(db, config, new KeyRing(config.instanceKey ?? null), instanceId);
    if (!Object.keys(env).length) await onStep({ step: 'mail', state: 'warn', msg: 'Kein Versandweg (Mailserver oder SMTP-Zugang) – WordPress sendet keine Mails.' });
    return env;
  } catch (e) {
    await onStep({ step: 'mail', state: 'warn', msg: `Mailversand nicht eingerichtet: ${(e as Error).message}`.slice(0, 300) });
    return {};
  }
}

/** SMTP-Zugang der Instanz auf WordPress übernehmen (nach dem Speichern im Instanz-Editor, Regel 91) */
export async function wpApplyMail(db: Db, config: ServerConfig, instanceId: string, env: Record<string, string>): Promise<{ ok: boolean; message: string }> {
  let t: Awaited<ReturnType<typeof wpTarget>>;
  try {
    t = await wpTarget(db, config, instanceId);
  } catch (e) {
    return { ok: false, message: `Gespeichert, noch nicht auf WordPress übernommen: ${(e as Error).message}`.slice(0, 300) };
  }
  let mail: { state: string; msg: string } | null = null;
  try {
    await run(t, env, async (x) => {
      if (x.step === 'mail' && x.state !== 'running') mail = x;
    });
  } catch (e) {
    return { ok: false, message: `Nicht auf WordPress übernommen: ${(e as Error).message}`.slice(0, 300) };
  }
  const m = mail as { state: string; msg: string } | null;
  return m && m.state === 'ok' ? { ok: true, message: `WordPress sendet jetzt so (${m.msg}).` } : { ok: false, message: m?.msg ?? 'WordPress hat den Mailversand nicht bestätigt.' };
}

async function run(t: Awaited<ReturnType<typeof wpTarget>>, setup: Record<string, string>, onStep: StepSink): Promise<void> {
  let r: { code: number | null; result: Record<string, unknown> | null };
  try {
    r = await wpLong(t, { action: 'wp_setup', setup }, onStep);
  } catch (e) {
    throw new ApiError('unavailable', reasonText(e));
  }
  if (r.code !== 0 || r.result?.ok !== true) throw new ApiError('unavailable', String(r.result?.error ?? 'WordPress liess sich nicht einrichten.').slice(0, 300));
}

async function oidc(db: Db, config: ServerConfig, actor: Actor, instanceId: string, onStep: StepSink) {
  await onStep({ step: 'login', state: 'running', msg: 'Anmeldung über Pocket ID einrichten' });
  try {
    await wpLogin(db, config, actor, instanceId, true);
    await onStep({ step: 'login', state: 'ok', msg: 'Anmeldung über Pocket ID („Im WordPress anmelden“)' });
  } catch (e) {
    await onStep({ step: 'login', state: 'warn', msg: `Anmeldung über Pocket ID noch nicht eingerichtet: ${(e as Error).message}`.slice(0, 300) });
  }
}

/* ------------------------------------------------------------------------------------------- Administrator */
const ADMIN_USER_RE = /^(?!admin$)[a-z0-9][a-z0-9._-]{2,59}$/;
const ADMIN_PASSWORD_RE = /^[A-Za-z0-9._-]{16,200}$/;
const randomPassword = () => Array.from({ length: 32 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'[randomInt(57)]).join('');
const loginAddress = (host: string) => `https://${host}/wp-login.php`;

/**
 * Benutzername und Kennwort des ersten Administrators VOR dem Anlegen in den Zugangsdaten der Instanz ablegen (Reiny
 * 23.12.2026). Gibt es sie schon (früherer Versuch), werden sie wieder verwendet.
 */
async function ensureAdmin(db: Db, actor: Actor, instanceId: string, domain: string, host: string): Promise<{ username: string; password: string }> {
  if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  const keys = actor.keys;
  return withTx(db, async (tx) => {
    const c = (await tx.query('SELECT c.id, c.title, c.owner_user_id, c.username_enc, c.password_enc FROM wp_site s JOIN credential c ON c.id = s.admin_credential_id AND c.deleted_at IS NULL WHERE s.instance_id = $1', [instanceId])).rows[0];
    if (c) {
      const k = await keys.userKey(tx, c.owner_user_id);
      const username = decField(k, 'credential', 'username', c.id, c.username_enc);
      const password = decField(k, 'credential', 'password', c.id, c.password_enc);
      if (ADMIN_USER_RE.test(username) && ADMIN_PASSWORD_RE.test(password)) {
        await audit(tx, actor, 'credential', c.id, 'access', `Passwort von „${c.title}“ für „Auf Server anlegen“ verwendet`);
        return { username, password };
      }
    }
    const username = `cmx-${randomBytes(4).toString('hex')}`;
    const password = randomPassword();
    const saved = await saveRecordTx(tx, credentials, { data: { title: `WordPress ${domain}`, serverId: null, instanceId, username, address: loginAddress(host), port: null, notes: '', sharedWithUserIds: [], password } }, actor);
    await tx.query(
      `INSERT INTO wp_site (instance_id, admin_credential_id) VALUES ($1, $2)
       ON CONFLICT (instance_id) DO UPDATE SET admin_credential_id = $2, admin_confirmed = false`,
      [instanceId, saved.id],
    );
    return { username, password };
  });
}

/** Rückmeldung des Servers: Läuft WordPress mit den hinterlegten Zugangsdaten? Sonst (Website übernommen) wieder löschen. */
export async function wpAdminResult(db: Db, actor: Actor, instanceId: string, states: ReadonlySet<string>): Promise<void> {
  if (states.has('ok')) {
    await db.query('UPDATE wp_site SET admin_confirmed = true WHERE instance_id = $1', [instanceId]);
  } else if (states.has('warn')) {
    await withTx(db, async (tx) => {
      // schon einmal bestätigt: Das Kennwort wurde später in WordPress geändert, der Eintrag gehört der Person
      const c = (await tx.query('DELETE FROM credential WHERE id = (SELECT admin_credential_id FROM wp_site WHERE instance_id = $1 AND NOT admin_confirmed) RETURNING id, title', [instanceId])).rows[0];
      if (c) await audit(tx, actor, 'credential', c.id, 'delete', `„${c.title}“ entfernt: Die bestehende Website behält ihre eigenen Zugangsdaten`);
    });
  }
}

/**
 * Angaben für „cmx-instance create“ zusammenstellen, BEVOR auf dem Server etwas entsteht (Reiny 23.12.2026): Der Server
 * installiert WordPress damit, solange es nur intern erreichbar ist, und veröffentlicht die Website erst danach. Früher lief
 * die Installation als zweiter Auftrag nach dem Veröffentlichen; bis dahin hätte jeder Besucher die Website übernehmen können.
 */
export async function wpSetupForCreate(db: Db, config: ServerConfig, actor: Actor, inst: { id: string; domain: string }, stage: string | null, choice: WpSetupChoice, onStep: StepSink): Promise<Record<string, string>> {
  const name = String((await db.query('SELECT name FROM instance WHERE id = $1', [inst.id])).rows[0]?.name ?? '').trim() || inst.domain;
  const email = await firstAdminEmail(db);
  if (!email) throw new ApiError('validation', 'Keine aktive Administration mit E-Mail-Adresse für den WordPress-Administrator.');
  const admin = await ensureAdmin(db, actor, inst.id, inst.domain, stage ?? inst.domain);
  const setup: Record<string, string> = { TITLE_B64: b64(name), ADMIN_EMAIL: email, ADMIN_USER: admin.username, ADMIN_PASSWORD: admin.password };
  if (stage) setup.PUBLIC = '0';
  const tpl = choice.plugins || choice.settings ? await loadWpTemplate(db) : null;
  if (tpl && choice.settings) {
    const s = tpl.settings;
    Object.assign(setup, { LOCALE: s.locale, TIMEZONE: s.timezone, START_OF_WEEK: String(s.startOfWeek), UPLOADS_YEARMONTH: s.uploadsByMonth ? '1' : '0', DATE_FORMAT: s.dateFormat, TIME_FORMAT: s.timeFormat });
  }
  if (tpl && choice.plugins && tpl.plugins.length) setup.PLUGINS = tpl.plugins.map((p) => p.slug).join(',');
  Object.assign(setup, await mailAccess(db, config, inst.id, onStep));
  return setup;
}

/** nach erfolgreichem Anlegen (WordPress ist installiert und online): Anmeldung über Pocket ID */
export async function wpSetupAfterCreate(db: Db, config: ServerConfig, actor: Actor, instanceId: string, choice: WpSetupChoice, onStep: StepSink): Promise<void> {
  await audit(db, actor, 'instance', instanceId, 'update', `WordPress eingerichtet${choice.plugins ? ', Plugins der Vorlage' : ''}${choice.settings ? ', Grundeinstellungen der Vorlage' : ''}`);
  await oidc(db, config, actor, instanceId, onStep);
}

/** Adresse in den Zugangsdaten auf die Live-Domain (nur, wenn dort noch die Temp-Domain steht) */
async function adminAddressLive(db: Db, config: ServerConfig, instanceId: string, domain: string) {
  const c = (await db.query('SELECT c.id, c.owner_user_id, c.address_enc, st.stage_domain FROM wp_site s JOIN credential c ON c.id = s.admin_credential_id JOIN instance_stage st ON st.instance_id = s.instance_id WHERE s.instance_id = $1', [instanceId])).rows[0];
  if (!c) return;
  const k = await new KeyRing(config.instanceKey ?? null).userKey(db, c.owner_user_id);
  if (decField(k, 'credential', 'address', c.id, c.address_enc) !== loginAddress(c.stage_domain)) return;
  await db.query('UPDATE credential SET address_enc = $2, version = version + 1, updated_at = now() WHERE id = $1', [c.id, encField(k, 'credential', 'address', c.id, loginAddress(domain))]);
}

/** nach dem ersten Livegang: Suchmaschinen erlauben, Mailweg für den Live-Container, Pocket-ID-Client für die Domain */
export async function wpSetupAfterFirstLive(db: Db, config: ServerConfig, actor: Actor, instanceId: string, onStep: StepSink): Promise<void> {
  const t = await wpTarget(db, config, instanceId);
  await run(t, { PUBLIC: '1' }, onStep);
  await adminAddressLive(db, config, instanceId, t.domain).catch(() => undefined);
  await oidc(db, config, actor, instanceId, onStep);
}

/** beim Entfernen der Instanz: Absender-Postfach löschen */
export async function wpRemoveMailbox(config: ServerConfig, domain: string): Promise<boolean> {
  const cfg = await loadMailProvision(config.mailProvisionFile ?? undefined);
  return cfg ? removeSiteMailbox(cfg, siteMailboxLocal(domain)) : false;
}
