/**
 * Uptime Kuma: Monitore der Websites automatisch anlegen und entfernen (Wunsch Reiny 20.12.2026).
 *
 * Uptime Kuma hat dafür keine REST-Schnittstelle, nur Socket.IO. CMX spricht es über das interne Netz
 * (CMX_UPTIME_KUMA_URL, z. B. http://uptime-kuma:3001) mit dem eingebauten WebSocket von Node an. Die eigene
 * Anmeldung von Kuma ist abgeschaltet (Schranke davor, services/setup.sh), Kuma meldet die Verbindung dann selbst an
 * („autoLogin“). Monitore liegen in der Gruppe „Websites“ und bekommen den Alarm-Webhook „CMX One Alarme“.
 * Zuordnung in CMX wie bisher über die Domain der überwachten Adresse (monitoring/poller.ts).
 */

/** Testersatz: eigene Verbindung statt WebSocket */
export const kumaHooks: { connect?: (url: string) => KumaSocket } = {};

export interface KumaSocket {
  send(data: string): void;
  close(): void;
  onmessage: ((data: string) => void) | null;
  onclose: (() => void) | null;
}

/** Engine.IO/Socket.IO v4 (nur Text): Pakete lesen und schreiben */
export function parsePacket(raw: string): { kind: 'open' | 'ping' | 'connect' | 'event' | 'ack' | 'error' | 'other'; id?: number; data?: unknown[] } {
  if (raw.startsWith('0')) return { kind: 'open' };
  if (raw === '2') return { kind: 'ping' };
  if (!raw.startsWith('4')) return { kind: 'other' };
  const t = raw[1];
  const rest = raw.slice(2);
  if (t === '0') return { kind: 'connect' };
  if (t === '4') return { kind: 'error' };
  const m = /^(\d*)([\s\S]*)$/.exec(rest)!;
  let data: unknown;
  try {
    data = JSON.parse(m[2]!);
  } catch {
    return { kind: 'other' };
  }
  if (!Array.isArray(data)) return { kind: 'other' };
  const id = m[1] ? Number(m[1]) : undefined;
  if (t === '2') return { kind: 'event', id, data };
  if (t === '3') return { kind: 'ack', id, data };
  return { kind: 'other' };
}
export const eventPacket = (id: number, name: string, ...args: unknown[]) => `42${id}${JSON.stringify([name, ...args])}`;

function nativeSocket(url: string): KumaSocket {
  const ws = new WebSocket(url);
  const s: KumaSocket = { send: (d) => ws.send(d), close: () => ws.close(), onmessage: null, onclose: null };
  ws.addEventListener('message', (e) => s.onmessage?.(typeof e.data === 'string' ? e.data : ''));
  ws.addEventListener('close', () => s.onclose?.());
  ws.addEventListener('error', () => s.onclose?.());
  return s;
}

interface Session {
  emit<R = Record<string, unknown>>(name: string, ...args: unknown[]): Promise<R>;
  monitors: Record<string, Record<string, unknown>>;
  notifications: { id: number; name: string }[];
}

/** Verbinden, auf „autoLogin“ und die Monitorliste warten, Arbeit ausführen, schliessen */
async function withKuma<T>(baseUrl: string, work: (s: Session) => Promise<T>, timeoutMs = 30_000): Promise<T> {
  const u = new URL(baseUrl);
  const url = `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}/socket.io/?EIO=4&transport=websocket`;
  const sock = (kumaHooks.connect ?? nativeSocket)(url);
  let seq = 0;
  const acks = new Map<number, (v: unknown) => void>();
  const state: Session = { emit: undefined as never, monitors: {}, notifications: [] };
  let loggedIn = false;
  let gotList = false;
  let closed = false;
  const ready = new Promise<void>((resolve, reject) => {
    const check = () => loggedIn && gotList && resolve();
    sock.onclose = () => ((closed = true), reject(new Error('Uptime Kuma hat die Verbindung geschlossen.')));
    sock.onmessage = (raw) => {
      const p = parsePacket(raw);
      if (p.kind === 'open') sock.send('40');
      else if (p.kind === 'ping') sock.send('3');
      else if (p.kind === 'error') reject(new Error('Uptime Kuma lehnt die Verbindung ab.'));
      else if (p.kind === 'ack' && p.id !== undefined) acks.get(p.id)?.(p.data?.[0]), acks.delete(p.id);
      else if (p.kind === 'event' && p.data) {
        const [name, arg] = p.data as [string, unknown];
        if (name === 'autoLogin') loggedIn = true;
        if (name === 'monitorList' && arg && typeof arg === 'object') (state.monitors = arg as Session['monitors']), (gotList = true);
        if (name === 'notificationList' && Array.isArray(arg)) state.notifications = arg as Session['notifications'];
        check();
      }
    };
  });
  state.emit = <R,>(name: string, ...args: unknown[]) =>
    new Promise<R>((resolve, reject) => {
      if (closed) return reject(new Error('Uptime Kuma nicht verbunden.'));
      const id = seq++;
      const t = setTimeout(() => (acks.delete(id), reject(new Error(`Uptime Kuma antwortet nicht (${name}).`))), 15_000);
      acks.set(id, (v) => (clearTimeout(t), resolve(v as R)));
      sock.send(eventPacket(id, name, ...args));
    });
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Uptime Kuma: keine automatische Anmeldung (eigene Anmeldung von Kuma muss abgeschaltet sein).')), timeoutMs);
      }),
    ]);
    // Liste der Benachrichtigungen kommt kurz nach der Anmeldung
    for (let i = 0; i < 10 && !state.notifications.length; i++) await new Promise((r) => setTimeout(r, 100));
    return await work(state);
  } finally {
    clearTimeout(timer);
    sock.close();
  }
}

export const WEBSITES_GROUP = 'Websites';
const httpMonitor = (name: string, url: string) => ({
  type: 'http',
  name,
  url,
  method: 'GET',
  interval: 60,
  retryInterval: 60,
  resendInterval: 0,
  maxretries: 1,
  timeout: 30,
  accepted_statuscodes: ['200-399'],
  notificationIDList: {} as Record<string, boolean>,
  ignoreTls: false,
  upsideDown: false,
  maxredirects: 10,
  expiryNotification: true,
  dns_resolve_type: 'A',
  dns_resolve_server: '1.1.1.1',
  kafkaProducerBrokers: [],
  kafkaProducerSaslOptions: { mechanism: 'None' },
  kafkaProducerSsl: false,
  kafkaProducerAllowAutoTopicCreation: false,
  httpBodyEncoding: 'json',
  conditions: [],
});
const hostOf = (m: Record<string, unknown>) => {
  try {
    return typeof m.url === 'string' && m.url ? new URL(m.url).hostname.toLowerCase() : '';
  } catch {
    return '';
  }
};

/** Monitor für https://<domain>/ anlegen, falls es für die Domain noch keinen gibt. Ergebnis: angelegt ja/nein */
export async function kumaEnsureWebsite(baseUrl: string, domain: string): Promise<{ created: boolean }> {
  const d = domain.toLowerCase();
  return withKuma(baseUrl, async (k) => {
    const mons = Object.values(k.monitors);
    if (mons.some((m) => m.type !== 'group' && hostOf(m) === d)) return { created: false };
    let gid = mons.find((m) => m.type === 'group' && m.name === WEBSITES_GROUP)?.id as number | undefined;
    if (!gid) {
      const g = await k.emit<{ ok: boolean; msg?: string; monitorID?: number }>('add', { ...httpMonitor(WEBSITES_GROUP, ''), type: 'group', url: null });
      if (!g.ok) throw new Error(`Uptime Kuma: Gruppe nicht angelegt (${g.msg ?? ''}).`);
      gid = g.monitorID;
    }
    const m = httpMonitor(d, `https://${d}/`);
    const hook = k.notifications.find((n) => n.name === 'CMX One Alarme');
    if (hook) m.notificationIDList[String(hook.id)] = true;
    const a = await k.emit<{ ok: boolean; msg?: string }>('add', { ...m, parent: gid ?? null });
    if (!a.ok) throw new Error(`Uptime Kuma: Monitor nicht angelegt (${a.msg ?? ''}).`);
    return { created: true };
  });
}

/** Alle Monitore der Gruppe „Websites“ für die Domain entfernen. Ergebnis: Anzahl entfernt */
export async function kumaRemoveWebsite(baseUrl: string, domain: string): Promise<{ removed: number }> {
  const d = domain.toLowerCase();
  return withKuma(baseUrl, async (k) => {
    const mons = Object.values(k.monitors);
    const gid = mons.find((m) => m.type === 'group' && m.name === WEBSITES_GROUP)?.id;
    let removed = 0;
    for (const m of mons.filter((x) => x.type !== 'group' && hostOf(x) === d && gid !== undefined && x.parent === gid)) {
      const r = await k.emit<{ ok: boolean }>('deleteMonitor', m.id);
      if (r.ok) removed++;
    }
    return { removed };
  });
}
