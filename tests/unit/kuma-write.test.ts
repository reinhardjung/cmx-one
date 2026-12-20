import { afterEach, describe, expect, it } from 'vitest';
import { eventPacket, kumaEnsureWebsite, kumaHooks, kumaRemoveWebsite, parsePacket } from '../../apps/server/src/monitoring/kuma-write';
import { fakeKuma } from '../server/fake-kuma';

afterEach(() => {
  kumaHooks.connect = undefined;
});

describe('Uptime Kuma: Monitore der Websites', () => {
  it('Socket.IO-Pakete lesen und schreiben', () => {
    expect(parsePacket('0{"sid":"a"}').kind).toBe('open');
    expect(parsePacket('2').kind).toBe('ping');
    expect(parsePacket('40{}').kind).toBe('connect');
    expect(parsePacket('42["monitorList",{}]')).toEqual({ kind: 'event', id: undefined, data: ['monitorList', {}] });
    expect(parsePacket('4312[{"ok":true}]')).toEqual({ kind: 'ack', id: 12, data: [{ ok: true }] });
    expect(parsePacket('42kaputt').kind).toBe('other');
    expect(eventPacket(3, 'add', { a: 1 })).toBe('423["add",{"a":1}]');
  });

  it('legt Gruppe „Websites“ und Monitor mit Alarm-Webhook an; zweites Mal nichts; Entfernen nur in der Gruppe', async () => {
    const k = fakeKuma({ '1': { id: 1, type: 'http', name: 'Fremd', url: 'https://andere.ch/' } });
    expect(await kumaEnsureWebsite('http://uptime-kuma:3001', 'WWW.Shop.ch')).toEqual({ created: true });
    expect(k.urls[0]).toBe('ws://uptime-kuma:3001/socket.io/?EIO=4&transport=websocket');
    expect(k.calls.map((c) => c.name)).toEqual(['add', 'add']);
    expect(k.calls[0]!.args[0]).toMatchObject({ type: 'group', name: 'Websites' });
    expect(k.calls[1]!.args[0]).toMatchObject({ type: 'http', name: 'www.shop.ch', url: 'https://www.shop.ch/', parent: 100, notificationIDList: { '7': true }, accepted_statuscodes: ['200-399'] });
    expect(await kumaEnsureWebsite('http://uptime-kuma:3001', 'www.shop.ch')).toEqual({ created: false });
    expect(k.calls).toHaveLength(2);
    expect(await kumaRemoveWebsite('http://uptime-kuma:3001', 'andere.ch')).toEqual({ removed: 0 });
    expect(await kumaRemoveWebsite('http://uptime-kuma:3001', 'www.shop.ch')).toEqual({ removed: 1 });
    expect(k.calls.at(-1)).toEqual({ name: 'deleteMonitor', args: [101] });
  });

  it('ohne automatische Anmeldung: verständlicher Fehler', async () => {
    fakeKuma({}, { autoLogin: false });
    await expect(kumaEnsureWebsite('http://uptime-kuma:3001', 'shop.ch')).rejects.toThrow(/Anmeldung/);
  }, 40_000);
});
