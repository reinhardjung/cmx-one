import { describe, expect, it } from 'vitest';
import { parseCmxManifest, siteSlug, websiteCreateIssues, websiteIssues, websiteSettingsIssues, websiteFormsIssues, type Website } from '@cmx/contracts';

const C1 = 'a'.repeat(40);
const C2 = 'b'.repeat(40);

describe('Modul „Websites“ – Regeln', () => {
  it('Repo-Namen, Anlegen und Einstellungen', () => {
    expect(siteSlug('Bäckerei Müller & Söhne AG')).toBe('baeckerei-mueller-soehne-ag');
    expect(siteSlug('Café Crème')).toBe('cafe-creme');
    expect(websiteCreateIssues({ name: '!!!', contactId: null, serverId: null, domain: 'x' }).map((e) => e.field)).toEqual(['name', 'domain']);
    expect(websiteCreateIssues({ name: 'Shop', contactId: null, serverId: null, domain: 'https://shop.example.ch/' })).toEqual([]);
    const f = (i: Parameters<typeof websiteSettingsIssues>[0]) => websiteSettingsIssues(i).map((e) => e.field);
    expect(f({ domains: [] })).toEqual(['domains']);
    expect(f({ domains: ['a.ch', 'A.ch'] })).toEqual(['domains']);
    expect(f({ domains: ['a.ch', 'x'] })).toEqual(['domains.1']);
    expect(f({ domains: ['a.ch', 'www.a.ch'] })).toEqual([]);
  });

  it('Handlungsbedarf', () => {
    const w = { repoError: null, serverId: 's', liveCommit: C1, builds: [{ commit: C2, builtAt: '', result: 'success', log: '' }], lastDeploy: null } as unknown as Website;
    expect(websiteIssues(w).map((i) => i.text)).toEqual(['Neuerer Build nicht live']);
    expect(websiteIssues({ ...w, serverId: null, liveCommit: null, repoError: 'x' }).map((i) => i.tone)).toEqual(['danger', 'warning', 'warning']);
  });

  it('cmx.yaml: eng begrenzt, eindeutig', () => {
    expect(parseCmxManifest('# Kommentar\ntype: static\ndatabase: false\ndomains:\n  - shop.example.ch\nenv:\n  - SITE_URL  # beim Build\n')).toEqual({ manifest: { type: 'static', database: false, domains: ['shop.example.ch'], env: ['SITE_URL'] } });
    expect(parseCmxManifest('type: static\n')).toEqual({ manifest: { type: 'static', database: false, domains: [], env: [] } });
    for (const bad of ['', 'type: php\n', 'type: server\n', 'type: static\nfoo: 1\n', 'type: static\ndomains: a.ch\n', 'type: static\nenv:\n  - kleingeschrieben\n', '  - x.ch\n']) expect(parseCmxManifest(bad)).toHaveProperty('error');
  });

  it('Formulare (Regel 90): Empfänger, eigener SMTP-Server nur mit Server und Absender', () => {
    const base = { mode: 'stalwart' as 'stalwart' | 'custom', smtpHost: '', smtpPort: 587, smtpTls: 'starttls' as const, smtpUser: '', fromAddress: '', fromName: '', recipients: ['info@example.ch'] };
    const f = (i: Partial<typeof base> & { password?: string }) => websiteFormsIssues({ ...base, ...i }).map((e) => e.field);
    expect(f({})).toEqual([]);
    expect(f({ recipients: [] })).toEqual(['recipients']);
    expect(f({ recipients: ['x'] })).toEqual(['recipients.0']);
    expect(f({ recipients: ['a@b.ch', 'A@b.ch'] })).toEqual(['recipients']);
    expect(f({ recipients: ['1@a.ch', '2@a.ch', '3@a.ch', '4@a.ch', '5@a.ch', '6@a.ch'] })).toEqual(['recipients']);
    expect(f({ mode: 'custom' })).toEqual(['smtpHost', 'fromAddress']);
    expect(f({ mode: 'custom', smtpHost: 'mail.example.ch', fromAddress: 'web@example.ch', smtpPort: 0 })).toEqual(['smtpPort']);
    expect(f({ mode: 'custom', smtpHost: 'mail.example.ch', fromAddress: 'web@example.ch', password: 'a\nb' })).toEqual(['password']);
  });
});
