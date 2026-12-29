/**
 * MailScan als Datensatz (29.12.2026, Regeln 125 und 169): was die gemeinsame Schnittstelle (`mailscans` in entities.ts) und
 * die Prüfung (spam.ts) beide brauchen. Postfächer der CMX-Benutzer stehen in derselben Tabelle, sind hier aber nur Zahlen.
 */
import { MAILSCAN_STATE_TEXT, type FieldError, type Mailscan, type MailscanInput } from '@cmx/contracts';
import type { Queryable } from '../db/pool';

export const BOX_PWD = (id: string) => ['spam_mailbox', 'password', id] as const;
/** Server des eigenen Mailservers; setzt registerSpamRoutes, entities.ts kennt keine Konfiguration */
export const mailscanServer: { host: () => Promise<string | undefined> } = { host: () => Promise.resolve(undefined) };

const own = (col: string) => `coalesce((SELECT m.${col}::text FROM user_mailbox m WHERE m.user_id = t.user_id), t.${col}::text)`;
export const MAILSCAN_USER = own('username');
export const MAILSCAN_STATE = `CASE WHEN NOT t.active THEN 'paused' WHEN coalesce((SELECT s.mode FROM spam_settings s WHERE s.id = 1), 'off') = 'off' THEN 'off'
  WHEN t.error <> '' THEN 'failed' WHEN t.checked_at IS NOT NULL THEN 'active' ELSE 'new' END`;
export const MAILSCAN_STATE_LABEL = `(CASE (${MAILSCAN_STATE}) ${Object.entries(MAILSCAN_STATE_TEXT).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ')} END)`;
export const mailscanWeek = (id: string) => {
  const n = (more: string) => `(SELECT count(*)::int FROM spam_check k WHERE k.mailbox_id = ${id} AND k.created_at > now() - interval '7 days'${more})`;
  return { checked: n(''), spam: n(" AND k.verdict <> 'ok' AND k.action <> 'restored'"), phishing: n(" AND k.verdict = 'phishing' AND k.action <> 'restored'") };
};
/** Postfächer der Benutzer nur, solange sie verbunden sind */
export const MAILSCAN_VISIBLE = `(t.user_id IS NULL OR EXISTS (SELECT 1 FROM user_mailbox m JOIN app_user u ON u.id = m.user_id WHERE m.user_id = t.user_id AND u.active AND m.password IS NOT NULL AND m.imap_host <> ''))`;

/** Berechnete Felder; `contactName` = Ausdruck für den Namen des Kontakts */
export async function decorateMailscans(q: Queryable, recs: Mailscan[], contactName: string): Promise<void> {
  const w = mailscanWeek('t.id');
  const rows = (
    await q.query(
      `SELECT t.id::text, t.user_id IS NOT NULL AS own, coalesce((SELECT u.display_name FROM app_user u WHERE u.id = t.user_id), ${contactName}, '') AS customer, ${MAILSCAN_STATE} AS state, t.checked_at AS "checkedAt",
              ${MAILSCAN_USER} AS username, ${own('imap_host')} AS "imapHost", ${own('imap_port')}::int AS "imapPort", ${own('imap_tls')} AS "imapTls", ${own('folder')} AS folder,
              ${w.checked} AS "checkedWeek", ${w.spam} AS "spamWeek", ${w.phishing} AS "phishingWeek"
         FROM spam_mailbox t WHERE t.id = ANY($1::uuid[])`,
      [recs.map((r) => r.id)],
    )
  ).rows;
  const by = new Map(rows.map((r) => [r.id as string, r]));
  const host = (await mailscanServer.host())?.toLowerCase();
  for (const r of recs) {
    const x = by.get(r.id);
    if (x) Object.assign(r, x, { checkedAt: x.checkedAt ? new Date(x.checkedAt).toISOString() : null, external: !x.own && x.imapHost.toLowerCase() !== host });
  }
}

/** Dasselbe Postfach nur einmal */
export async function mailscanDuplicate(q: Queryable, id: string, n: MailscanInput): Promise<FieldError[]> {
  const known = (await q.query('SELECT 1 FROM spam_mailbox WHERE user_id IS NULL AND deleted_at IS NULL AND id <> $1 AND lower(imap_host) = lower($2) AND lower(username) = lower($3) AND folder = $4', [id, n.imapHost, n.username, n.folder])).rowCount;
  return known ? [{ field: 'username', message: 'Dieses Postfach gibt es schon.' }] : [];
}
