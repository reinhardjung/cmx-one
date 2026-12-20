import { kumaHooks, parsePacket, type KumaSocket } from '../../apps/server/src/monitoring/kuma-write';

/** Uptime-Kuma-Ersatz: Socket.IO-Pakete wie Kuma 2 mit abgeschalteter Anmeldung (autoLogin) */
export function fakeKuma(monitors: Record<string, Record<string, unknown>> = {}, opts: { autoLogin?: boolean } = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  let nextId = 100;
  const urls: string[] = [];
  kumaHooks.connect = (url) => {
    urls.push(url);
    const s: KumaSocket = {
      onmessage: null,
      onclose: null,
      close: () => undefined,
      send: (d) => {
        const out = (x: string) => queueMicrotask(() => s.onmessage?.(x));
        if (d === '40') {
          out('40{"sid":"x"}');
          if (opts.autoLogin !== false) out('42["autoLogin"]');
          out(`42${JSON.stringify(['monitorList', monitors])}`);
          out(`42${JSON.stringify(['notificationList', [{ id: 7, name: 'CMX One Alarme' }]])}`);
          return;
        }
        const p = parsePacket(d);
        if (p.kind !== 'event' || p.id === undefined) return;
        const [name, ...args] = p.data as [string, ...unknown[]];
        calls.push({ name, args });
        if (name === 'add') {
          const id = nextId++;
          monitors[String(id)] = { id, ...(args[0] as object) };
          out(`43${p.id}${JSON.stringify([{ ok: true, monitorID: id }])}`);
        } else if (name === 'deleteMonitor') {
          delete monitors[String(args[0])];
          out(`43${p.id}${JSON.stringify([{ ok: true }])}`);
        }
      },
    };
    queueMicrotask(() => s.onmessage?.('0{"sid":"e","pingInterval":25000}'));
    return s;
  };
  return { calls, monitors, urls };
}
