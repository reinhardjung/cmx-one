import type { ServerInput } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import type { Client, TestServer } from './helpers';

const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
export const SCANNER_IP = '198.51.100.9';
export const CMX_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
export const fingerprintOf = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
export const serverInput = (x: Partial<ServerInput>): ServerInput => ({ name: 'Server', status: 'unknown', hostname: '', ipAddress: '', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: '', ...x });

/** Nachgebildeter Scanner hinter dem echten Termix-Plugin: Scans laufen immer dort, nie auf dem Server von CMX One */
export async function startFakeScanner() {
  const fake: FakeTermix = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: CMX_KEY };
  const st = {
    fake,
    termix,
    /** Startbefehle */
    started: [] as string[],
    stopped: 0,
    zip: 'PK-fern',
    /** Meldung des Skripts beim Abbruch; '' = Scan gelingt */
    fail: '',
    /** solange true, laufen alle Scans; oder nur die mit diesen Ids */
    hold: false as boolean | string[],
    /** eingetragener Server mit geprüftem Zugang, auf Wunsch als Scanner */
    async add(s: TestServer, api: ReturnType<Client['api']>, name = 'Scanner', ip = SCANNER_IP, isScanner = true): Promise<string> {
      const r = await api.servers.save({ data: serverInput({ name, ipAddress: ip, sshUser: 'root' }) });
      await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now(), is_scanner = $3 WHERE id = $1', [r.id, fingerprintOf(fake.serverKey.hex), isScanner]);
      return r.id;
    },
  };
  fake.execHandler.fn = (cmd) => {
    if (cmd.includes('CMX_JOB_STARTED')) return st.started.push(cmd), { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    if (!cmd.includes('@@STATE')) return st.stopped++, { stdout: '', code: 0 };
    const first = /\+1 /.test(cmd);
    if (Array.isArray(st.hold) ? st.hold.some((id) => cmd.includes(id)) : st.hold) return { stdout: '@@STATE running\n', code: 0 };
    return { stdout: st.fail ? `@@STATE done 1\n${first ? `Abbruch: ${st.fail}\n` : ''}` : `@@STATE done 0\n${first ? `CMX_WEBSCAN_ZIP:${Buffer.from(st.zip).toString('base64')}\n` : ''}`, code: 0 };
  };
  return st;
}
export type FakeScanner = Awaited<ReturnType<typeof startFakeScanner>>;
