import { describe, expect, it, afterEach } from 'vitest';
import { installedVersions, isNewer, latestVersion, resetVersionCache, versionHooks, versionOf } from '../../apps/server/src/platform/service-versions';
import { footerHooks, footerServiceList, resetFooterCache } from '../../apps/server/src/platform/footer-services';

afterEach(() => {
  delete versionHooks.fetch;
  delete footerHooks.fetch;
  resetVersionCache();
  resetFooterCache();
});

describe('Footer-Symbole: Versionen (17.12.2026)', () => {
  it('liest die installierte Version aus den Abbildern', () => {
    const v = installedVersions('"stalwartlabs/stalwart:v1.2.4 ghcr.io/bulwarkmail/webmail:1.22.2 fleetdm/fleet:v4.89.0 mirotalk/sfu@sha256:abc ghcr.io/termix-ssh/termix:26.10.5@sha256:28a6 postgres:17-alpine"');
    expect(v).toEqual({ mail: '1.2.4', webmail: '1.22.2', devices: '4.89.0', terminal: '26.10.5' });
    expect(versionOf('fleet-v4.90.1')).toBe('4.90.1');
    expect(isNewer('1.10.0', '1.9.9')).toBe(true);
    expect(isNewer('1.2.4', '1.2.4')).toBe(false);
  });

  it('neueste Version von GitHub, Fehler = unbekannt', async () => {
    versionHooks.fetch = (async () => new Response(JSON.stringify({ tag_name: 'v1.3.0' }), { status: 200 })) as typeof fetch;
    expect(await latestVersion('mail')).toBe('1.3.0');
    resetVersionCache();
    versionHooks.fetch = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    expect(await latestVersion('mail')).toBeNull();
    expect(await latestVersion('meet')).toBeNull();
  });

  it('Liste mit allen Diensten: nicht installiert, nicht konfiguriert, Version', async () => {
    footerHooks.fetch = (async () => new Response('ok', { status: 200 })) as typeof fetch;
    versionHooks.fetch = (async () => new Response(JSON.stringify({ tag_name: 'v1.3.0' }), { status: 200 })) as typeof fetch;
    const list = await footerServiceList({ serviceLinks: { mail: 'https://mail.example.ch/admin', uptime: 'https://uptime.example.ch' }, serviceVersions: { mail: '1.2.4' }, mailProvisionFile: '/x', monitoring: { beszel: null, uptimeKuma: null } });
    const by = (k: string) => list.find((x) => x.key === k)!;
    expect(by('patch').state).toBe('not_installed');
    expect(by('mail')).toMatchObject({ state: 'connected', version: '1.2.4', latestVersion: '1.3.0', configured: true });
    expect(by('uptime')).toMatchObject({ state: 'connected', configured: false, version: null });
  });
});
