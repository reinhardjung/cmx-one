import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/** 7.3 CMX-Zugang je Server: öffentlicher CMX-Schlüssel, Host-Schlüssel erst nach Bestätigung (über das echte CMX-Plugin). */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});

const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');

describe('7.3 CMX-Zugang (Termix)', () => {
  it('öffentlicher Schlüssel, Host-Schlüssel erst nach Bestätigung, abweichender abgelehnt', async () => {
    fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
    const f = fake;
    const termix: TermixConfig = { url: f.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
    const s = await startServer({ termix });
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: '', responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
    const a = await api.serverAccess.get(server.id);
    expect(a).toMatchObject({ configured: true, publicKey: PUB, sshUser: 'deploy', fingerprint: null, verifiedAt: null });
    expect(a.installCommand).toContain(`'${PUB}'`);
    // erster Kontakt: nichts gespeichert, Fingerabdruck zur Bestätigung
    expect(await api.serverAccess.verify(server.id)).toEqual({ state: 'confirm', fingerprint: fp(f.serverKey.hex) });
    expect(f.hostKeys.size).toBe(0);
    await expect(api.serverAccess.verify(server.id, 'SHA256:' + 'A'.repeat(43))).rejects.toMatchObject({ code: 'conflict' });
    const ok = await api.serverAccess.verify(server.id, fp(f.serverKey.hex));
    expect(ok.state).toBe('verified');
    expect(ok.state === 'verified' && ok.access).toMatchObject({ fingerprint: fp(f.serverKey.hex) });
    expect(f.hosts[0]).toMatchObject({ authType: 'key', credentialId: 5, overrideCredentialUsername: true, shareSshAuth: false });
    // Schlüssel beim Server entfernt → verständliche Meldung
    f.authorized.value = false;
    await expect(api.serverAccess.verify(server.id)).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('deploy') });
  });
});
