/**
 * Payrexx-Anbindung des Online-Shops (20.12.2026): Zahlungsseite („Gateway“) für eine Rechnung anlegen und den Zustand
 * abfragen. Anmeldung mit dem API-Schlüssel der Instanz im Kopf X-API-KEY (wie payrexx-php). Der Zahlungseingang
 * wird nie aus der Rückmeldung (Webhook) übernommen, sondern immer bei Payrexx nachgefragt.
 */
export interface PayrexxConfig {
  api: string;
  instance: string;
  secret: string;
  /** Look-&-Feel-Profil der Zahlungsseite, leer = Standard */
  look?: string;
  /** nur Tests */
  fetch?: typeof fetch;
}
export interface PayrexxGateway {
  id: number;
  link: string;
  status: string;
  amount: number;
  currency: string;
  referenceId: string;
}
export class PayrexxError extends Error {}

const TIMEOUT_MS = 15_000;

async function call(cfg: PayrexxConfig, method: 'GET' | 'POST', path: string, form?: URLSearchParams): Promise<PayrexxGateway> {
  const url = `${cfg.api}/${path}?instance=${encodeURIComponent(cfg.instance)}`;
  let res: Response;
  try {
    res = await (cfg.fetch ?? fetch)(url, {
      method,
      headers: { 'X-API-KEY': cfg.secret, Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: form?.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new PayrexxError('Payrexx ist nicht erreichbar.');
  }
  const text = (await res.text()).slice(0, 200_000);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new PayrexxError(`Payrexx antwortet unerwartet (HTTP ${res.status}).`);
  }
  const b = body as { status?: string; message?: string; data?: unknown };
  const g = Array.isArray(b.data) ? (b.data[0] as Record<string, unknown> | undefined) : undefined;
  if (!res.ok || b.status !== 'success' || !g) throw new PayrexxError(`Payrexx: ${String(b.message ?? `HTTP ${res.status}`).slice(0, 200)}`);
  const id = Number(g.id);
  const link = typeof g.link === 'string' ? g.link : '';
  if (!Number.isSafeInteger(id) || id <= 0) throw new PayrexxError('Payrexx: Zahlungsseite ohne Nummer.');
  if (link && !/^https:\/\/[^\s"'<>]{1,490}$/.test(link)) throw new PayrexxError('Payrexx: ungültiger Zahlungslink.');
  return { id, link, status: String(g.status ?? ''), amount: Number(g.amount ?? 0), currency: String(g.currency ?? ''), referenceId: String(g.referenceId ?? '') };
}

/** Zahlungsseite für einen Betrag (in Rappen/Cent) anlegen */
export function createGateway(
  cfg: PayrexxConfig,
  p: { amountCents: number; currency: string; referenceId: string; purpose: string; successUrl: string; failedUrl: string; cancelUrl: string; email: string; company: string; firstName: string; lastName: string },
): Promise<PayrexxGateway> {
  const f = new URLSearchParams();
  f.set('amount', String(p.amountCents));
  f.set('currency', p.currency);
  f.set('referenceId', p.referenceId);
  f.set('purpose', p.purpose);
  f.set('successRedirectUrl', p.successUrl);
  f.set('failedRedirectUrl', p.failedUrl);
  f.set('cancelRedirectUrl', p.cancelUrl);
  f.set('skipResultPage', '1');
  if (cfg.look) f.set('lookAndFeelProfile', cfg.look);
  for (const [k, v] of [['email', p.email], ['company', p.company], ['forename', p.firstName], ['surname', p.lastName]] as const) if (v.trim()) f.set(`fields[${k}][value]`, v.trim());
  return call(cfg, 'POST', 'Gateway/', f);
}

export const getGateway = (cfg: PayrexxConfig, id: number): Promise<PayrexxGateway> => call(cfg, 'GET', `Gateway/${id}/`);

/** Zugang prüfen (Instanz + API-Schlüssel) über SignatureCheck; wirft PayrexxError mit verständlichem Grund */
export async function checkAccess(cfg: PayrexxConfig): Promise<void> {
  let res: Response;
  try {
    res = await (cfg.fetch ?? fetch)(`${cfg.api}/SignatureCheck/?instance=${encodeURIComponent(cfg.instance)}`, {
      headers: { 'X-API-KEY': cfg.secret, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new PayrexxError('Payrexx ist nicht erreichbar.');
  }
  let b: { status?: string; message?: string } = {};
  try {
    b = JSON.parse((await res.text()).slice(0, 100_000)) as typeof b;
  } catch {
    /* unten */
  }
  if (!res.ok || b.status !== 'success') throw new PayrexxError(`Payrexx lehnt den Zugang ab: ${String(b.message ?? `HTTP ${res.status}`).slice(0, 200)}`);
}
