/**
 * Ein-Klick-Anmeldung im WordPress-Admin über Pocket ID (20.12.2026).
 *
 * Die CMX-App hat keinen Pocket-ID-API-Schlüssel. Den Client „wp-<domain>“ legt deshalb der Reparatur-Dienst des eigenen
 * Servers an (cmx-hostsec.sh, Auftrag „<id> wp_oidc <domain>“ → cmx.sh wp-oidc-client). Er schreibt das Client-Secret nach
 * <hostsecDir>/wp-oidc/<domain>.secret (nur für die App lesbar). Danach richtet cmx-wp oidc das Plugin
 * „OpenID Connect Generic“ in WordPress ein und legt die Administratoren von CMX One als WordPress-Administratoren an.
 * Die Anmeldung selbst läuft dann über wp-login.php?force_redirect=1 (startet die Pocket-ID-Anmeldung sofort).
 * Das Secret erscheint nie in Protokoll, Audit oder Fehlermeldung.
 */
import { ApiError } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import type { Actor } from '../engine/types';
import { hostsecReady, parseRunState } from '../hostsec/actions';
import { reasonText, wpShort, wpTarget } from './remote';

/** Testersatz: Wartezeit auf den Reparatur-Dienst */
export const wpLoginHooks: { waitMs: number; pollMs: number } = { waitMs: 180_000, pollMs: 2_000 };

const SECRET_RE = /^[A-Za-z0-9._~+/=-]{8,512}$/;

export const loginUrl = (domain: string) => `https://${domain}/wp-login.php?force_redirect=1&redirect_to=${encodeURIComponent(`https://${domain}/wp-admin/`)}`;

async function readSecret(dir: string, domain: string): Promise<string | null> {
  const p = join(dir, 'wp-oidc', `${domain}.secret`);
  try {
    const st = await lstat(p);
    if (!st.isFile() || st.size > 1024) return null;
    const s = (await readFile(p, 'utf8')).trim();
    return SECRET_RE.test(s) ? s : null;
  } catch {
    return null;
  }
}

/** Adresse, unter der WordPress gerade läuft: Temp-Domain, solange die Instanz nicht live ist */
export async function currentHost(db: Db, instanceId: string, domain: string): Promise<string> {
  const st = (await db.query('SELECT stage_domain, live_at FROM instance_stage WHERE instance_id = $1', [instanceId])).rows[0];
  return st && !st.live_at && typeof st.stage_domain === 'string' ? st.stage_domain : domain;
}

/** Client beim Reparatur-Dienst anfordern und auf das Ergebnis warten */
async function requestClient(db: Db, config: Pick<ServerConfig, 'hostsecDir'>, domain: string): Promise<void> {
  const dir = config.hostsecDir!;
  const open = (await db.query("SELECT 1 FROM host_action WHERE state IN ('queued','running') AND job_id IS NULL")).rowCount;
  if (open) throw new ApiError('conflict', 'Der Reparatur-Dienst des Servers ist gerade beschäftigt. Bitte in einer Minute erneut versuchen.');
  const id = randomUUID();
  const tmp = join(dir, 'inbox', `.request-${id}`);
  await writeFile(tmp, `${id} wp_oidc ${domain}\n`, { mode: 0o600 });
  await rename(tmp, join(dir, 'inbox', 'request'));
  const until = Date.now() + wpLoginHooks.waitMs;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, wpLoginHooks.pollMs));
    let st: string;
    try {
      st = await readFile(join(dir, 'runs', `${id}.state`), 'utf8');
    } catch {
      continue;
    }
    const s = parseRunState(st);
    if (s.state === 'succeeded') return;
    if (s.state === 'failed') {
      let log = '';
      try {
        log = (await readFile(join(dir, 'runs', `${id}.log`), 'utf8')).trim().split('\n').slice(-3).join(' ');
      } catch {
        /* ohne Ausgabe */
      }
      throw new ApiError('unavailable', `Pocket-ID-Client liess sich nicht anlegen${log ? `: ${log.slice(0, 300)}` : '.'}`);
    }
  }
  throw new ApiError('unavailable', 'Der Reparatur-Dienst des Servers hat nicht rechtzeitig geantwortet (cmx-hostsec.path läuft nicht?).');
}

/**
 * Anmelde-Adresse liefern; beim ersten Mal (oder wenn WordPress die Anmeldung verloren hat) vorher einrichten.
 * Einrichten dauert bis zu einer Minute.
 */
export async function wpLogin(db: Db, config: ServerConfig, actor: Actor, instanceId: string, force = false): Promise<{ url: string; setup: boolean }> {
  const t = await wpTarget(db, config, instanceId);
  // solange nicht live: Anmeldung auf der Temp-Domain (Stage); nach dem ersten Livegang eigener Client für die Domain
  const host = await currentHost(db, instanceId, t.domain);
  const site = (await db.query('SELECT oidc FROM wp_site WHERE instance_id = $1', [instanceId])).rows[0];
  if (site?.oidc && !force) {
    await audit(db, actor, 'instance', instanceId, 'access', `Im WordPress-Admin von ${host} angemeldet (Pocket ID)`);
    return { url: loginUrl(host), setup: false };
  }
  if (!config.oidc) throw new ApiError('unavailable', 'Pocket ID ist in dieser Installation nicht eingerichtet.');
  if (!config.oidc.issuer.startsWith('https://')) throw new ApiError('unavailable', 'Pocket ID muss über https erreichbar sein.');
  if (!(await hostsecReady(config))) throw new ApiError('unavailable', 'Der Reparatur-Dienst ist auf dem CMX-Server noch nicht eingerichtet. Er kommt mit dem nächsten Update von CMX One.');
  let secret = force ? null : await readSecret(config.hostsecDir!, host);
  if (!secret) {
    await requestClient(db, config, host);
    secret = await readSecret(config.hostsecDir!, host);
    if (!secret) throw new ApiError('unavailable', 'Pocket ID hat kein Client-Secret geliefert.');
  }
  const admins = (await db.query("SELECT email FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 20")).rows.map((r) => String(r.email)).filter((e) => /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e));
  let r: Record<string, unknown>;
  try {
    r = await wpShort(t, { action: 'wp_oidc', oidc: { client_id: `wp-${host}`, client_secret: secret, issuer: config.oidc.issuer.replace(/\/$/, ''), admins } });
  } catch (e) {
    throw new ApiError('unavailable', reasonText(e));
  }
  if (r.ok !== true) throw new ApiError('unavailable', String(r.error ?? 'Anmeldung liess sich in WordPress nicht einrichten.').slice(0, 300));
  await db.query("INSERT INTO wp_site (instance_id, oidc, status_due_at) VALUES ($1, true, now()) ON CONFLICT (instance_id) DO UPDATE SET oidc = true", [instanceId]);
  await audit(db, actor, 'instance', instanceId, 'update', `Anmeldung über Pocket ID in WordPress (${host}) eingerichtet`);
  return { url: loginUrl(host), setup: true };
}
