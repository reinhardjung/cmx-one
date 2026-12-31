/**
 * Postfach je CMX-Benutzer (Entscheid 15.12.2026): Bei der Anmeldung über Pocket ID legt CMX in Stalwart ein Postfach
 * an (Adresse nach CMX_MAIL_ADDRESS_SCHEME), verbindet es mit „Ungelesen“ im Dashboard und legt die Zugangsdaten
 * verschlüsselt in den Tresor des Benutzers. Der Zugang zur Verwaltung von Stalwart kommt aus einer Secret-Datei
 * (CMX_MAIL_PROVISION_FILE, von deploy/services/mail/stalwart.py geschrieben) und ist nur im internen Docker-Netz
 * erreichbar. Fehler halten die Anmeldung nie auf; der nächste Login versucht es erneut.
 */
import { mailboxLocalPart, MAIL_ADDRESS_SCHEMES, type MailAddressScheme } from '@cmx/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { audit } from '../audit';
import { encField, KeyRing } from '../auth/keys';
import { withTx, type Db } from '../db/pool';

export interface MailProvisionConfig {
  url: string;
  user: string;
  password: string;
  domain: string;
  imapHost: string;
  imapPort: number;
  webmailUrl: string;
  scheme: MailAddressScheme;
  /** bestehende Postfächer der Installation (Teil vor dem @ → Passwort), die ein Administrator übernimmt */
  adopt: Record<string, string>;
  /** Anmeldung im Webmail ohne Passwort (16.12.2026): gemeinsamer Schlüssel mit Bulwark (BULWARK_JWT_AUTH_SECRET) */
  webmailSso: { secret: string; issuer: string } | null;
  /** Virenschutz (Regel 188): Schlüssel, mit dem Stalwart die Prüfung der Mails anfragt */
  virusToken?: string;
}

const INTERNAL = /^http:\/\/[a-z0-9.-]+(:\d{1,5})?$/i;
const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

/** Liest und prüft die Datei; null = Mail nicht eingerichtet (Datei fehlt, leer oder ungültig) */
export async function loadMailProvision(file: string | undefined): Promise<MailProvisionConfig | null> {
  if (!file) return null;
  let c: Partial<MailProvisionConfig>;
  try {
    const raw = (await readFile(file, 'utf8')).trim();
    if (!raw) return null;
    c = JSON.parse(raw) as Partial<MailProvisionConfig>;
  } catch {
    return null;
  }
  const ok =
    typeof c.url === 'string' && INTERNAL.test(c.url) &&
    typeof c.user === 'string' && !!c.user &&
    typeof c.password === 'string' && c.password.length >= 12 &&
    typeof c.domain === 'string' && DOMAIN.test(c.domain) &&
    typeof c.imapHost === 'string' && DOMAIN.test(c.imapHost) &&
    typeof c.webmailUrl === 'string' && /^https:\/\/[a-z0-9.-]+$/i.test(c.webmailUrl);
  if (!ok) return null;
  return {
    url: c.url!.replace(/\/$/, ''),
    user: c.user!,
    password: c.password!,
    domain: c.domain!.toLowerCase(),
    imapHost: c.imapHost!.toLowerCase(),
    imapPort: Number.isInteger(c.imapPort) ? c.imapPort! : 993,
    webmailUrl: c.webmailUrl!,
    scheme: MAIL_ADDRESS_SCHEMES.includes(c.scheme as MailAddressScheme) ? (c.scheme as MailAddressScheme) : 'vorname',
    adopt: c.adopt && typeof c.adopt === 'object' ? (c.adopt as Record<string, string>) : {},
    virusToken: typeof c.virusToken === 'string' && c.virusToken.length >= 32 ? c.virusToken : '',
    webmailSso:
      c.webmailSso && typeof c.webmailSso.secret === 'string' && c.webmailSso.secret.length >= 32 && typeof c.webmailSso.issuer === 'string' && c.webmailSso.issuer
        ? { secret: c.webmailSso.secret, issuer: c.webmailSso.issuer }
        : null,
  };
}

/* ----------------------------------------------------------------------------- Stalwart-Verwaltung (JMAP) */
const USING = ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'];
export const provisionHooks: { fetch?: typeof fetch } = {};

export async function jmap(cfg: MailProvisionConfig, method: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await (provisionHooks.fetch ?? fetch)(`${cfg.url}/jmap/`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Basic ${Buffer.from(`${cfg.user}:${cfg.password}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ using: USING, methodCalls: [[method, args, '0']] }),
  });
  if (!res.ok) throw new Error(`Stalwart antwortet mit HTTP ${res.status}`);
  const body = (await res.json()) as { methodResponses?: [string, Record<string, unknown>, string][] };
  const [name, out] = (body.methodResponses?.[0] ?? ['error', { type: 'leere Antwort' }, '0']) as [string, Record<string, unknown>, string];
  if (name === 'error') throw new Error(`${method}: ${String(out.type ?? '')} ${String(out.description ?? '')}`.trim());
  for (const key of ['notCreated', 'notUpdated']) {
    const bad = out[key] as Record<string, { type?: string; description?: string }> | undefined;
    for (const v of Object.values(bad ?? {})) throw new Error(`${method}: ${v.type ?? ''} ${v.description ?? ''}`.trim());
  }
  return out;
}

type Aliases = Record<string, { name: string; domainId?: string }>;

async function stalwartNames(cfg: MailProvisionConfig): Promise<{ names: Set<string>; domainId: string; accounts: { id: string; name: string; aliases?: Aliases }[] }> {
  const dq = (await jmap(cfg, 'x:Domain/query', {})).ids as string[] | undefined;
  const domains = dq?.length ? ((await jmap(cfg, 'x:Domain/get', { ids: dq, properties: ['id', 'name'] })).list as { id: string; name: string }[]) : [];
  const domainId = domains.find((d) => d.name?.toLowerCase() === cfg.domain)?.id;
  if (!domainId) throw new Error(`Domain ${cfg.domain} fehlt in Stalwart`);
  const aq = (await jmap(cfg, 'x:Account/query', {})).ids as string[] | undefined;
  const accounts = aq?.length ? ((await jmap(cfg, 'x:Account/get', { ids: aq, properties: ['id', 'name', 'aliases'] })).list as { id: string; name: string; aliases?: Aliases }[]) : [];
  const names = new Set<string>();
  for (const a of accounts) {
    if (a.name) names.add(a.name.toLowerCase().split('@')[0]!);
    for (const al of Object.values(a.aliases ?? {})) if (al?.name) names.add(al.name.toLowerCase());
  }
  return { names, domainId, accounts };
}

/** Postfächer in Stalwart (für die Monitoring-Seite „Stalwart“) */
export async function listMailboxes(cfg: MailProvisionConfig): Promise<{ address: string; description: string; aliases: string[] }[]> {
  const aq = (await jmap(cfg, 'x:Account/query', {})).ids as string[] | undefined;
  if (!aq?.length) return [];
  const list = (await jmap(cfg, 'x:Account/get', { ids: aq, properties: ['id', 'name', 'description', 'aliases', '@type'] })).list as { name?: string; description?: string; aliases?: Record<string, { name: string }>; '@type'?: string }[];
  return list
    .filter((a) => a.name && (a['@type'] ?? 'User') === 'User')
    .map((a) => {
      const local = a.name!.toLowerCase();
      return { address: local.includes('@') ? local : `${local}@${cfg.domain}`, description: (a.description ?? '').slice(0, 200), aliases: Object.values(a.aliases ?? {}).map((x) => `${x.name}@${cfg.domain}`) };
    })
    .sort((a, b) => a.address.localeCompare(b.address));
}

const newPassword = () => randomBytes(18).toString('base64url');

export interface ProvisionUser {
  id: string;
  displayName: string;
  email: string;
  role: string;
}

/** Legt das Postfach an (falls nötig). Gibt die Adresse zurück oder null, wenn nichts zu tun war. */
const running = new Set<string>();

export async function provisionMailbox(db: Db, instanceKey: Buffer | null, cfg: MailProvisionConfig | null, u: ProvisionUser): Promise<string | null> {
  if (!cfg || !instanceKey || running.has(u.id)) return null;
  running.add(u.id);
  try {
    return await provisionOnce(db, instanceKey, cfg, u);
  } finally {
    running.delete(u.id);
  }
}

async function provisionOnce(db: Db, instanceKey: Buffer, cfg: MailProvisionConfig, u: ProvisionUser): Promise<string | null> {
  const row = (await db.query('SELECT mail_address FROM app_user WHERE id = $1', [u.id])).rows[0];
  if (!row || row.mail_address) return null;
  const base = mailboxLocalPart(u.displayName, u.email, cfg.scheme);
  if (!base) return null;

  const { names, domainId, accounts } = await stalwartNames(cfg);
  let local = base;
  let password: string;
  let createdId: string | undefined;
  // Postfach des Administrators aus der Installation übernehmen statt ein zweites anzulegen. Es heisst wie seine E-Mail
  // vor dem @ (z. B. info@), nicht unbedingt wie sein Name.
  const adopt = u.role === 'admin' ? await adoptableMailbox(db, cfg, names, [installMailboxName(u.email), base]) : null;
  if (adopt) {
    local = adopt;
    password = cfg.adopt[adopt]!;
    // Die Adresse nach dem Schema soll trotzdem ankommen; ein Fehler hier hält die Übernahme nicht auf
    if (!names.has(base)) await addAlias(cfg, domainId, accounts, adopt, base).catch(() => undefined);
  } else {
    for (let n = 2; names.has(local); n++) local = `${base}${n}`;
    password = newPassword();
    const out = await jmap(cfg, 'x:Account/set', {
      create: {
        u: {
          '@type': 'User', name: local, domainId, description: u.displayName.slice(0, 200),
          credentials: { '0': { '@type': 'Password', secret: password } },
          roles: { '@type': 'User' }, permissions: { '@type': 'Inherit' }, quotas: {}, aliases: {}, memberGroupIds: {}, locale: 'de-CH',
          encryptionAtRest: { '@type': 'Disabled' },
        },
      },
    });
    createdId = (out.created as Record<string, { id?: string }> | undefined)?.u?.id;
  }
  const address = `${local}@${cfg.domain}`;
  const keys = new KeyRing(instanceKey);
  const save = () => withTx(db, async (tx) => {
    const k = await keys.userKey(tx, u.id);
    await tx.query('UPDATE app_user SET mail_address = $2, updated_at = now() WHERE id = $1', [u.id, address]);
    // „Ungelesen“ im Dashboard: nur verbinden, wenn der Benutzer noch kein eigenes Postfach eingetragen hat
    await tx.query(
      `INSERT INTO user_mailbox (user_id, imap_host, imap_port, imap_tls, username, folder, password, webmail_url)
       VALUES ($1, $2, $3, 'imaps', $4, 'INBOX', $5, $6) ON CONFLICT (user_id) DO NOTHING`,
      [u.id, cfg.imapHost, cfg.imapPort, address, encField(k, 'user_mailbox', 'password', u.id, password), cfg.webmailUrl],
    );
    const id = randomUUID();
    const text = [
      `E-Mail-Adresse: ${address}`,
      `Benutzername: ${address}`,
      `Passwort: ${password}`,
      '',
      `Webmail: ${cfg.webmailUrl}`,
      `IMAP: ${cfg.imapHost}, Port ${cfg.imapPort} (SSL/TLS)`,
      `SMTP: ${cfg.imapHost}, Port 465 (SSL/TLS)`,
    ].join('\n');
    await tx.query('INSERT INTO vault_item (id, owner_user_id, kind, title_enc, body_enc, e2e) VALUES ($1, $2, $3, $4, $5, false)', [
      id, u.id, 'note', encField(k, 'vault_item', 'title', id, `Postfach ${address}`), encField(k, 'vault_item', 'body', id, text),
    ]);
    await audit(tx, null, 'settings', u.id, 'create', adopt ? `Bestehendes Postfach ${address} übernommen` : `Postfach ${address} automatisch angelegt`);
  });
  try {
    await save();
  } catch (e) {
    // Niemand kennt das Passwort des neuen Kontos: wieder entfernen, sonst entstünde beim nächsten Versuch „name2“
    if (createdId) await jmap(cfg, 'x:Account/set', { destroy: [createdId] }).catch(() => undefined);
    throw e;
  }
  return address;
}

/** Name des Postfachs, das deploy/services/mail/stalwart.py aus der Admin-E-Mail bildet */
const installMailboxName = (email: string) => email.split('@')[0]!.toLowerCase().replace(/[^a-z0-9._-]/g, '');

/** Erstes übernehmbares Postfach der Installation; nie eines, das schon einem anderen CMX-Benutzer gehört */
async function adoptableMailbox(db: Db, cfg: MailProvisionConfig, names: Set<string>, candidates: string[]): Promise<string | null> {
  for (const name of candidates) {
    if (!name || !names.has(name) || !cfg.adopt[name]) continue;
    const taken = await db.query('SELECT 1 FROM app_user WHERE lower(mail_address) = $1', [`${name}@${cfg.domain}`]);
    if (!taken.rows.length) return name;
  }
  return null;
}

async function addAlias(cfg: MailProvisionConfig, domainId: string, accounts: { id: string; name: string; aliases?: Aliases }[], account: string, alias: string): Promise<void> {
  const a = accounts.find((x) => x.name?.toLowerCase().split('@')[0] === account);
  if (!a) return;
  const list = [...Object.values(a.aliases ?? {}).map((x) => ({ name: x.name, domainId: x.domainId ?? domainId })), { name: alias, domainId }];
  await jmap(cfg, 'x:Account/set', { update: { [a.id]: { aliases: Object.fromEntries(list.map((x, i) => [String(i), x])) } } });
}

/**
 * Absender-Postfach einer Website (WordPress fertig einrichten, 20.12.2026): je Website ein eigenes Konto in Stalwart,
 * damit ein Leck in einer Website nur deren Absender betrifft. Besteht es schon, bekommt es ein neues Passwort
 * (das alte kennt CMX nicht). Gibt Adresse und Passwort zurück; das Passwort speichert CMX nicht.
 */
export async function ensureSiteMailbox(cfg: MailProvisionConfig, local: string, description: string): Promise<{ address: string; password: string }> {
  if (!/^[a-z0-9][a-z0-9.-]{0,62}$/.test(local)) throw new Error('Ungültiger Name für das Postfach');
  const { domainId } = await stalwartNames(cfg);
  const existing = await siteMailboxId(cfg, local);
  if (existing) await jmap(cfg, 'x:Account/set', { destroy: [existing] });
  const password = newPassword();
  await jmap(cfg, 'x:Account/set', {
    create: {
      w: {
        '@type': 'User', name: local, domainId, description: description.slice(0, 200),
        credentials: { '0': { '@type': 'Password', secret: password } },
        roles: { '@type': 'User' }, permissions: { '@type': 'Inherit' }, quotas: {}, aliases: {}, memberGroupIds: {}, locale: 'de-CH',
        encryptionAtRest: { '@type': 'Disabled' },
      },
    },
  });
  return { address: `${local}@${cfg.domain}`, password };
}

async function siteMailboxId(cfg: MailProvisionConfig, local: string): Promise<string | null> {
  const aq = (await jmap(cfg, 'x:Account/query', {})).ids as string[] | undefined;
  if (!aq?.length) return null;
  const list = (await jmap(cfg, 'x:Account/get', { ids: aq, properties: ['id', 'name'] })).list as { id: string; name?: string }[];
  return list.find((a) => (a.name ?? '').toLowerCase().split('@')[0] === local)?.id ?? null;
}

/** Absender-Postfach einer entfernten Website löschen (Fehler nur melden) */
export async function removeSiteMailbox(cfg: MailProvisionConfig, local: string): Promise<boolean> {
  const id = await siteMailboxId(cfg, local);
  if (!id) return false;
  await jmap(cfg, 'x:Account/set', { destroy: [id] });
  return true;
}

/** Name des Absender-Postfachs einer Website: web-<domain mit Bindestrichen> */
export const siteMailboxLocal = (domain: string) => `web-${domain.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 63).replace(/-+$/, '');
