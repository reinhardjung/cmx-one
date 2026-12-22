import { describe, expect, it, afterEach } from 'vitest';
import { installedVersions, isNewer, latestVersions, resetVersionCache, versionHooks, versionOf } from '../../apps/server/src/platform/service-versions';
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
    expect(await latestVersions('mail')).toEqual({ stable: '1.3.0', preview: null });
    resetVersionCache();
    versionHooks.fetch = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    expect(await latestVersions('mail')).toEqual({ stable: null, preview: null });
    expect(await latestVersions('meet')).toEqual({ stable: null, preview: null });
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

/** GitHub nachgestellt: „latest“ und die Liste der Veröffentlichungen */
type Rel = { tag_name: string; prerelease?: boolean; draft?: boolean };
const github = (latest: Rel | null, list: Rel[] | null) => {
  versionHooks.fetch = (async (url: string) => {
    const body = url.endsWith('/releases/latest') ? latest : list;
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response('{}', { status: 404 });
  }) as typeof fetch;
};
const newsletter = async (installed: string) => {
  footerHooks.fetch = (async () => new Response('ok', { status: 200 })) as typeof fetch;
  const list = await footerServiceList({ serviceLinks: { newsletter: 'https://news.example.ch' }, serviceVersions: { newsletter: installed } });
  return list.find((x) => x.key === 'newsletter')!;
};

describe('Vorabversionen (22.12.2026): Beta ist kein Update, nur eine Zusatzinfo', () => {
  it('Beta als „latest“ gemeldet: neueste fertige Version bleibt 6.2.0, die neueste Beta steht separat', async () => {
    github({ tag_name: 'v7.0.0-beta.3' }, [{ tag_name: 'v7.0.0-beta.3' }, { tag_name: 'v7.0.0-beta.2' }, { tag_name: 'v6.2.0' }, { tag_name: 'v6.1.0' }]);
    expect(await newsletter('6.2.0')).toMatchObject({ latestVersion: '6.2.0', latestPreview: '7.0.0-beta.3' });
  });

  it('fertige neuere Version neben der Beta wird weiterhin erkannt', async () => {
    github({ tag_name: 'v7.0.0-beta.3' }, [{ tag_name: 'v7.0.0-beta.3' }, { tag_name: 'v6.3.0' }, { tag_name: 'v6.2.0' }]);
    expect(await newsletter('6.2.0')).toMatchObject({ latestVersion: '6.3.0', latestPreview: '7.0.0-beta.3' });
  });

  it('Beta zu einer schon fertigen Version zählt nicht mehr', async () => {
    github({ tag_name: 'v7.0.0' }, [{ tag_name: 'v7.0.0' }, { tag_name: 'v7.0.0-rc.1' }, { tag_name: 'v6.2.0' }]);
    expect(await newsletter('6.2.0')).toMatchObject({ latestVersion: '7.0.0', latestPreview: null });
  });

  it('ohne fertige Version in der Liste bleibt die neueste fertige unbekannt, die Beta sichtbar', async () => {
    github({ tag_name: 'v7.0.0-beta.3' }, null);
    expect(await newsletter('6.2.0')).toMatchObject({ latestVersion: null, latestPreview: '7.0.0-beta.3' });
  });

  it('alpha, beta, rc: die am weitesten fortgeschrittene zählt, Entwürfe und andere Produkte im selben Projekt nicht', async () => {
    github({ tag_name: 'fleet-v5.0.1' }, [
      { tag_name: 'fleet-v5.2.0-beta1', draft: true },
      { tag_name: 'orbit-v9.0.0-beta1' },
      { tag_name: 'fleet-v5.1.0-rc.2', prerelease: true },
      { tag_name: 'fleet-v5.1.0-rc.10', prerelease: true },
      { tag_name: 'fleet-v5.1.0-beta.11', prerelease: true },
      { tag_name: 'fleet-v5.1.0-alpha.3', prerelease: true },
      { tag_name: 'fleet-v5.0.1' },
    ]);
    expect(await latestVersions('devices')).toEqual({ stable: '5.0.1', preview: '5.1.0-rc.10' });
  });

  it('Zusätze, die keine Vorabversion sind, bleiben fertige Versionen', async () => {
    github({ tag_name: 'release-26.12.2-tag' }, [{ tag_name: 'release-26.12.2-tag' }]);
    expect(await latestVersions('terminal')).toEqual({ stable: '26.12.2', preview: null });
  });
});
