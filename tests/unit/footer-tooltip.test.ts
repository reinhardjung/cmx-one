import type { ExternalServiceStatus } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { levelOf, tipOf } from '../../apps/web/src/shell/FooterServices';

const listmonk = (x: Partial<ExternalServiceStatus>): ExternalServiceStatus => ({
  key: 'newsletter',
  label: 'Newsletter',
  integration: 'Listmonk',
  state: 'connected',
  detail: 'Erreichbar',
  url: 'https://news.example.ch',
  version: '6.2.0',
  latestVersion: '6.2.0',
  latestPreview: null,
  configured: true,
  ...x,
});

describe('Fusszeile: Vorabversion im Tooltip (22.12.2026, Regel 71)', () => {
  it('Beta: Symbol bleibt grün, Tooltip nennt die Beta', () => {
    const s = listmonk({ latestPreview: '7.0.0-beta.3' });
    expect(levelOf(s)).toBe('green');
    expect(tipOf(s)).toBe('Listmonk 6.2.0 – alles in Ordnung, Beta 7.0.0-beta.3 verfügbar');
  });

  it('fertige neuere Version: blau, die Beta steht zusätzlich da', () => {
    const s = listmonk({ latestVersion: '6.3.0', latestPreview: '7.0.0-beta.3' });
    expect(levelOf(s)).toBe('blue');
    expect(tipOf(s)).toBe('Listmonk 6.2.0 – Update verfügbar (6.3.0), Beta 7.0.0-beta.3 verfügbar');
  });

  it('Alpha und Release Candidate heissen nicht Beta', () => {
    expect(tipOf(listmonk({ latestPreview: '7.0.0-alpha.1' }))).toContain('Alpha 7.0.0-alpha.1 verfügbar');
    expect(tipOf(listmonk({ latestPreview: '7.0.0-rc.1' }))).toContain('Vorabversion 7.0.0-rc.1 verfügbar');
  });

  it('ohne Vorabversion bleibt der Tooltip wie bisher', () => {
    expect(tipOf(listmonk({}))).toBe('Listmonk 6.2.0 – alles in Ordnung');
    expect(tipOf(listmonk({ state: 'unavailable', latestPreview: '7.0.0-beta.3' }))).toBe('Listmonk 6.2.0 – funktioniert nicht (nicht erreichbar)');
  });
});
