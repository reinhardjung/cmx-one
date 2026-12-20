/**
 * WordPress fertig einrichten (20.12.2026, Reiny): „Instanz anlegen, Typ WordPress, Domain angeben“ – CMX macht den Rest.
 *
 * Nach dem Anlegen (zuerst unter der Temp-Domain) installiert cmx-wp setup WordPress (Administrator = erste
 * CMX-Administration mit zufälligem Passwort), wendet auf Wunsch die eine WordPress-Vorlage an (Plugins aus wordpress.org
 * und Grundeinstellungen, beides getrennt wählbar; ohne Auswahl bleibt WordPress nackt), schliesst die Temp-Domain für
 * Suchmaschinen aus und richtet den Mailversand über ein eigenes Absender-Postfach in Stalwart ein. Danach die Anmeldung
 * über Pocket ID. Beim ersten Livegang: Suchmaschinen erlaubt, Mailweg und Pocket-ID-Client für die Live-Domain.
 * Passwörter erscheinen nie in Protokoll, Audit oder Fehlermeldung.
 */
import { ApiError, DEFAULT_WP_TEMPLATE, WP_SLUG_RE, wpTemplateIssues, type WpPluginHit, type WpSetupChoice, type WpTemplate } from '@cmx/contracts';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import type { Db, Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { KeyRing } from '../auth/keys';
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

/** nach „Auf Server anlegen“: installieren, Vorlage, Mail, Pocket ID. Wirft nur, wenn WordPress selbst nicht läuft. */
export async function wpSetupAfterCreate(db: Db, config: ServerConfig, actor: Actor, instanceId: string, choice: WpSetupChoice, onStage: boolean, onStep: StepSink): Promise<void> {
  const t = await wpTarget(db, config, instanceId);
  const name = String((await db.query('SELECT name FROM instance WHERE id = $1', [instanceId])).rows[0]?.name ?? '').trim() || t.domain;
  const email = await firstAdminEmail(db);
  if (!email) throw new ApiError('validation', 'Keine aktive Administration mit E-Mail-Adresse für den WordPress-Administrator.');
  const setup: Record<string, string> = { TITLE_B64: b64(name), ADMIN_EMAIL: email };
  if (onStage) setup.PUBLIC = '0';
  const tpl = choice.plugins || choice.settings ? await loadWpTemplate(db) : null;
  if (tpl && choice.settings) {
    const s = tpl.settings;
    Object.assign(setup, { LOCALE: s.locale, TIMEZONE: s.timezone, START_OF_WEEK: String(s.startOfWeek), UPLOADS_YEARMONTH: s.uploadsByMonth ? '1' : '0', DATE_FORMAT: s.dateFormat, TIME_FORMAT: s.timeFormat });
  }
  if (tpl && choice.plugins && tpl.plugins.length) setup.PLUGINS = tpl.plugins.map((p) => p.slug).join(',');
  Object.assign(setup, await mailAccess(db, config, instanceId, onStep));
  await run(t, setup, onStep);
  await audit(db, actor, 'instance', instanceId, 'update', `WordPress eingerichtet${choice.plugins ? ', Plugins der Vorlage' : ''}${choice.settings ? ', Grundeinstellungen der Vorlage' : ''}`);
  await oidc(db, config, actor, instanceId, onStep);
}

/** nach dem ersten Livegang: Suchmaschinen erlauben, Mailweg für den Live-Container, Pocket-ID-Client für die Domain */
export async function wpSetupAfterFirstLive(db: Db, config: ServerConfig, actor: Actor, instanceId: string, onStep: StepSink): Promise<void> {
  const t = await wpTarget(db, config, instanceId);
  await run(t, { PUBLIC: '1' }, onStep);
  await oidc(db, config, actor, instanceId, onStep);
}

/** beim Entfernen der Instanz: Absender-Postfach löschen */
export async function wpRemoveMailbox(config: ServerConfig, domain: string): Promise<boolean> {
  const cfg = await loadMailProvision(config.mailProvisionFile ?? undefined);
  return cfg ? removeSiteMailbox(cfg, siteMailboxLocal(domain)) : false;
}
