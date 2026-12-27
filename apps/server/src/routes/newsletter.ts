/**
 * Newsletter (Listmonk, 16.12.2026, Regel 60): Übersicht (nur Administration) und Listen je Kontakt (Kontaktrechte).
 * CMX ordnet Kontakte Listen zu; Einwilligung, Abmeldung und Versand bleiben in Listmonk.
 */
import { ApiError, type Contact, type NewsletterContact, type NewsletterOverview } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { checkRowAccess, loadRecords, requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { contacts } from '../entities';
import type { Router } from '../http/http';
import { LISTMONK_ERROR_TEXT, ListmonkFailure, listmonkClient, planLists } from '../newsletter/listmonk';

const EMAIL_RE = /^[^\s@'"<>]+@[^\s@'"<>]+\.[a-z]{2,}$/i;

/** Standard-E-Mail des Kontakts (Kanal „E-Mail“, Standard zuerst; sonst erste Person der Organisation) */
export function contactEmail(c: Pick<Contact, 'channels' | 'persons'>): string | null {
  const pick = (chs: Contact['channels']) => {
    const mails = chs.filter((ch) => ch.type === 'email' && EMAIL_RE.test(ch.value.trim()));
    return (mails.find((m) => m.isDefault) ?? mails[0])?.value.trim().toLowerCase() ?? null;
  };
  return pick(c.channels ?? []) ?? (c.persons ?? []).map((p) => pick(p.channels ?? [])).find(Boolean) ?? null;
}

export function registerNewsletterRoutes(r: Router, { db, config }: AppDeps): void {
  const lm = config.listmonk ? listmonkClient(config.listmonk) : null;
  const base = { configured: !!lm, simulated: false, url: config.listmonk?.publicUrl ?? '' };
  const live = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof ListmonkFailure) throw new ApiError('unavailable', LISTMONK_ERROR_TEXT[e.code]);
      throw e;
    }
  };

  r.get('/api/v1/newsletter/overview', async (req): Promise<NewsletterOverview> => {
    requirePerm(actorOf(req), 'settings.manage');
    if (!lm) return { ...base, sending: null, lists: [], campaigns: [], subscribers: 0, unsubscribed: 0, blocklisted: 0 };
    const [lists, campaigns, counts, sending] = await live(() => Promise.all([lm.lists(), lm.campaigns(), lm.counts(), lm.sending().catch(() => null)]));
    return { ...base, sending: sending && sending.state === 'on', lists, campaigns, ...counts };
  });

  const load = async (id: string, actor: ReturnType<typeof actorOf>, mode: 'read' | 'write') => {
    if (!UUID_RE.test(id)) throw new ApiError('validation', 'Ungültige Kontakt-ID.');
    await checkRowAccess(db, contacts as never, id, actor, mode);
    const [c] = await loadRecords<Contact>(db, contacts as never, [id], actor);
    if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
    return c;
  };
  const state = async (c: Contact): Promise<NewsletterContact> => {
    const email = contactEmail(c);
    if (!lm) return { ...base, email, status: null, lists: [], available: [], history: [] };
    const [available, sub] = await live(() => Promise.all([lm.lists(), email ? lm.byEmail(email) : Promise.resolve(null)]));
    const history = sub ? await lm.history(sub.id).catch(() => []) : [];
    return { ...base, email, status: sub?.status ?? null, lists: sub?.lists ?? [], available, history };
  };

  r.get('/api/v1/newsletter/contacts/:id', async (req): Promise<NewsletterContact> => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    return state(await load(req.params.id!, actor, 'read'));
  });

  r.put('/api/v1/newsletter/contacts/:id', async (req): Promise<NewsletterContact> => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const body = await req.body();
    if (!isRecord(body) || !Array.isArray(body.listIds) || body.listIds.length > 200 || !body.listIds.every((x) => Number.isInteger(x) && (x as number) > 0)) throw new ApiError('validation', 'Ungültige Listenauswahl.');
    const wanted = [...new Set(body.listIds as number[])];
    if (!lm) throw new ApiError('unavailable', 'Listmonk ist nicht angebunden.');
    const c = await load(req.params.id!, actor, 'write');
    const email = contactEmail(c);
    if (!email) throw new ApiError('validation', 'Der Kontakt hat keine E-Mail-Adresse.');
    const known = new Set((await live(() => lm.lists())).map((l) => l.id));
    if (wanted.some((id) => !known.has(id))) throw new ApiError('validation', 'Unbekannte Liste.');
    const sub = await live(() => lm.byEmail(email));
    if (!sub) {
      if (wanted.length) {
        await live(() => lm.create(email, c.displayName.slice(0, 200) || email, wanted, { cmx_contact_id: c.id }));
        await audit(db, actor, 'contact', c.id, 'update', `Newsletter: ${wanted.length} Liste(n) zugeordnet (Bestätigung offen)`);
      }
      return state(c);
    }
    const plan = planLists(sub.lists, wanted);
    if (sub.status === 'blocklisted' && plan.add.length) throw new ApiError('validation', 'Die Adresse ist in Listmonk gesperrt und erhält keine Newsletter.');
    await live(async () => {
      await lm.addLists(sub.id, plan.add);
      await lm.removeLists(sub.id, plan.remove);
    });
    if (plan.add.length || plan.remove.length) await audit(db, actor, 'contact', c.id, 'update', `Newsletter: ${plan.add.length} Liste(n) hinzugefügt, ${plan.remove.length} entfernt`);
    return state(c);
  });
}
