/**
 * Virenschutz für den eigenen Mailserver (Regel 188): Stalwart fragt bei jeder Mail über einen «MTA-Hook» hier nach,
 * bevor er sie annimmt. Mit Virus lehnt er sie ab, der Absender erfährt es. Antwortet ClamAV oder CMX One nicht, nimmt
 * Stalwart die Mail trotzdem an (deploy/services/mail/stalwart.py: tempFailOnError aus): Mail darf nie stehen bleiben.
 */
import { ApiError } from '@cmx/contracts';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AppDeps } from '../app';
import type { Router } from '../http/http';
import { readBody } from '../http/http';
import { isRecord } from '../engine/values';
import { loadMailProvision } from '../mail/provision';
import { ClamdUnavailable, scanBuffer, type Verdict } from './clamd';
import { report } from './guard';

/** grösste Mail in Stalwart (50 MB) samt JSON-Hülle */
const MAX_BODY = 120 * 1024 * 1024;
/** gleichzeitig höchstens so viele Mails im Arbeitsspeicher; weitere kommen ungeprüft an */
const PARALLEL = 3;
const TIMEOUT_MS = 25_000;
let active = 0;
const sha256 = (s: string) => createHash('sha256').update(s).digest();

const accept = (note?: string) => ({ action: 'accept', ...(note ? { modifications: [{ type: 'addHeader', name: 'X-CMX-Virus-Scan', value: note }] } : {}) });

export function registerVirusMailRoute(r: Router, { db, config }: AppDeps): void {
  r.post('/api/v1/mail/virus-check', async (req) => {
    const token = (await loadMailProvision(config.mailProvisionFile ?? undefined))?.virusToken ?? '';
    const given = /^Bearer (\S{32,200})$/.exec(String(req.raw.headers.authorization ?? ''))?.[1] ?? '';
    if (!token || !timingSafeEqual(sha256(given), sha256(token))) throw new ApiError('forbidden', 'Kein Zugang.');
    if (!config.clamav || active >= PARALLEL) return accept('not scanned');
    active++;
    try {
      const b: unknown = JSON.parse((await readBody(req.raw, MAX_BODY)).toString('utf8'));
      const message = isRecord(b) && isRecord(b.message) ? b.message : null;
      if (!message) throw new ApiError('validation', 'Mail erwartet.');
      // Kopfzeilen gehören dazu: Ohne sie erkennt ClamAV weder Aufbau noch Kodierung der Anhänge
      const headers = (Array.isArray(message.headers) ? message.headers : []).filter(Array.isArray).map(([n, v]) => `${n}: ${String(v).trim()}`);
      const raw = Buffer.from(`${headers.join('\r\n')}\r\n\r\n${String(message.contents ?? '')}`, 'utf8');
      let v: Verdict;
      try {
        v = await scanBuffer(config.clamav, raw, TIMEOUT_MS);
      } catch (e) {
        if (e instanceof ClamdUnavailable) return accept('not scanned');
        throw e;
      }
      if (v.state !== 'infected') return accept(v.state === 'clean' ? 'clean' : 'not scanned');
      const envelope = isRecord((b as Record<string, unknown>).envelope) ? ((b as Record<string, unknown>).envelope as Record<string, unknown>) : {};
      const address = (x: unknown) => (isRecord(x) ? String(x.address ?? '') : '').slice(0, 200);
      const context = isRecord((b as Record<string, unknown>).context) ? ((b as Record<string, unknown>).context as Record<string, unknown>) : {};
      const login = isRecord(context.sasl) ? String(context.sasl.login ?? '').slice(0, 200) : '';
      const from = address(envelope.from) || 'unbekannt';
      const to = (Array.isArray(envelope.to) ? envelope.to : []).map(address).filter(Boolean).slice(0, 10).join(', ');
      const details = [`Von: ${from}`, `An: ${to}`, `Virus: ${v.signature}`];
      // Der Absender wartet auf die Antwort: das Ticket entsteht daneben
      void (login
        ? report(db, config, `virus:mail-out:${login.toLowerCase()}`, {
            resource: login,
            summary: `Mail mit Virus aus dem Postfach ${login} abgelehnt`.slice(0, 200),
            what: `Aus dem Postfach ${login} sollte eine Mail mit einem Virus verschickt werden. CMX One hat sie abgelehnt, niemand hat sie erhalten.`,
            todo: 'Frage nach, ob die Person das selbst verschicken wollte. Wenn nicht, ändere sofort das Passwort des Postfachs und untersuche ihr Gerät. Schliesse danach das Ticket.',
            details: [`Angemeldet: ${login}`, ...details],
            severity: 'critical',
          }, false)
        : report(db, config, 'virus:mail-in', {
            resource: 'Mailserver',
            summary: 'Mail mit Virus abgelehnt',
            what: 'Der Mailserver hat eine Mail mit einem Virus abgelehnt. Sie ist in keinem Postfach angekommen, der Absender hat eine Fehlermeldung erhalten.',
            todo: 'Meist ist nichts zu tun. Kennst du den Absender, sag dieser Person Bescheid, ihr Gerät könnte befallen sein. Weitere Fälle stehen als Kommentar in diesem Ticket. Schliesse danach das Ticket.',
            details,
          }, false)
      ).catch((e: Error) => console.error(`[virenschutz] Ticket: ${e.message}`));
      return { action: 'reject', response: { status: 550, enhanced_status: '5.7.1', message: `Virus detected (${v.signature.slice(0, 100)}), message rejected`, disconnect: false } };
    } finally {
      active--;
    }
  }, { public: true, noCsrf: true });
}
