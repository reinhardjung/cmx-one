/**
 * WebScan (Reiny 24.12.2026): Adressen prüfen, Scan starten, Verlauf. Nur Administration, weil dabei Pakete an fremde
 * Anschlüsse gehen; dazu die Rechte „Server bearbeiten“ und „Dateien anlegen“.
 */
import { ApiError, WEBSCAN_MAX_ENTRIES, type WebscanInput } from '@cmx/contracts';
import { domainToASCII } from 'node:url';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { addScanner } from '../webscan/remote';
import { createWebConsent, sendWebConsent } from '../scan-consent';
import { invoiceWebscan, sendWebscan } from '../webscan/customer';
import { checkTargets, confirmedIps, startWebscan, webscanOverview, webscanRun } from '../webscan/run';

function admin(actor: Actor, write: boolean): Actor {
  requirePerm(actor, write ? 'servers.write' : 'servers.read');
  if (write) requirePerm(actor, 'files.write');
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  return actor;
}

const invalid = (field: string, message: string) => new ApiError('validation', message, [{ field, message }]);

function list(v: unknown, field: string, re: RegExp, message: string): string[] {
  if (!Array.isArray(v) || v.length > WEBSCAN_MAX_ENTRIES || !v.every((x) => typeof x === 'string' && x.length <= 253 && re.test(x))) throw invalid(field, message);
  return v as string[];
}

/** erstes Zeichen nie „-“: die Werte gehen als Argumente an das Skript */
function input(b: unknown): WebscanInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Angaben zum WebScan ungültig.');
  const name = typeof b.name === 'string' ? b.name.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '';
  if (name.length > 120) throw invalid('name', 'Der Name ist zu lang.');
  const targetServerId = b.targetServerId ?? null;
  if (targetServerId !== null && !(typeof targetServerId === 'string' && UUID_RE.test(targetServerId))) throw invalid('name', 'Bitte den Server neu auswählen.');
  if (b.serverId !== null && !(typeof b.serverId === 'string' && UUID_RE.test(b.serverId))) throw invalid('serverId', 'Bitte einen Scanner auswählen.');
  const contactId = b.contactId ?? null;
  if (contactId !== null && !(typeof contactId === 'string' && UUID_RE.test(contactId))) throw invalid('contactId', 'Bitte den Kunden neu auswählen.');
  const targets = list(b.targets, 'targets', /^[0-9A-Za-z:][0-9A-Za-z.:-]*(\/\d{1,3})?$/, `Bitte höchstens ${WEBSCAN_MAX_ENTRIES} IP-Adressen oder Hostnamen angeben, z. B. 203.0.113.10.`);
  const domainHint = `Bitte höchstens ${WEBSCAN_MAX_ENTRIES} Domains ohne https:// angeben, z. B. muster.ch.`;
  const domains = list(b.domains, 'domains', /^[\p{L}\p{N}][\p{L}\p{N}.-]*$/u, domainHint).map((d) => domainToASCII(d));
  if (domains.some((d) => !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(d))) throw invalid('domains', domainHint);
  if (!targets.length && !domains.length) throw invalid('targets', 'Bitte eine IP-Adresse oder eine Domain angeben.');
  return { name, contactId, targetServerId, serverId: b.serverId as string | null, targets, domains };
}

function confirmedOf(b: unknown): string[] {
  const c = (b as Record<string, unknown>).confirmed;
  if (!Array.isArray(c) || !c.every((x) => typeof x === 'string')) throw new ApiError('validation', 'Bitte zuerst die Adressen prüfen.');
  return c as string[];
}
function recipient(b: unknown): { via: 'email' | 'sms'; to: string } {
  const via = isRecord(b) ? b.via : null;
  if (via !== 'email' && via !== 'sms') throw new ApiError('validation', 'E-Mail oder SMS erwartet.');
  return { via, to: String((b as Record<string, unknown>).to ?? '') };
}

export function registerWebscanRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/webscan', async (req) => {
    admin(actorOf(req), false);
    const server = req.query.get('server');
    if (server !== null && !UUID_RE.test(server)) throw new ApiError('not_found', 'Server nicht gefunden.');
    return webscanOverview(db, config, server);
  });

  r.post('/api/v1/webscan/check', async (req) => {
    admin(actorOf(req), true);
    return checkTargets(db, config, input(await req.body()));
  });

  r.post('/api/v1/webscan/scanner', async (req) => {
    const actor = admin(actorOf(req), true);
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Ungültige Angaben.');
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    return addScanner(db, config, actor, { name: text(b.name).trim(), ipAddress: text(b.ipAddress).trim(), username: text(b.username).trim(), password: text(b.password), fingerprint: typeof b.fingerprint === 'string' ? b.fingerprint : undefined });
  });

  r.post('/api/v1/webscan', async (req) => {
    const actor = admin(actorOf(req), true);
    const b = await req.body();
    return startWebscan(db, req.keys, config, actor, input(b), confirmedOf(b));
  });

  r.post('/api/v1/webscan/consents', async (req) => {
    const actor = admin(actorOf(req), true);
    const b = await req.body();
    const x = input(b);
    return createWebConsent(db, config, actor, { ...x, ips: await confirmedIps(db, config, x, confirmedOf(b)) });
  });
  r.post('/api/v1/webscan/consents/:id/send', async (req) => {
    const actor = admin(actorOf(req), true);
    requirePerm(actor, 'contacts.read');
    const { via, to } = recipient(await req.body());
    await sendWebConsent(db, req.keys, config, actor, req.params.id!, via, to);
  });
  r.post('/api/v1/webscan/:id/send', async (req) => {
    const actor = admin(actorOf(req), true);
    requirePerm(actor, 'contacts.read');
    const { via, to } = recipient(await req.body());
    await sendWebscan(db, req.keys, config, actor, req.params.id!, via, to);
    return webscanRun(db, req.params.id!);
  });
  r.post('/api/v1/webscan/:id/receipt', async (req) => {
    const actor = admin(actorOf(req), true);
    requirePerm(actor, 'receipts.write');
    const b = await req.body();
    const id = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null);
    const articleId = isRecord(b) ? id(b.articleId) : null;
    const variantId = isRecord(b) ? id(b.variantId) : null;
    if (!articleId || !variantId) throw invalid('articleId', 'Bitte einen Artikel wählen.');
    return invoiceWebscan(db, config, actor, req.params.id!, articleId, variantId);
  });
}
