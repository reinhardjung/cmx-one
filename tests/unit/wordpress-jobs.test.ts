import { describe, expect, it } from 'vitest';
import { wpJobIssues, wpJobSteps } from '@cmx/contracts';
import { backupStamp, parseStatus, phpErrors, sections } from '../../apps/server/src/wordpress/parse';
// @ts-expect-error – Plugin-Modul ohne Typen
import { hostFingerprint, validateWordPress, wordpressScript } from '../../deploy/termix-plugin/backend.mjs';

describe('7.3 WordPress-Regeln', () => {
  it('Auftragsprüfung: Slug, höchstens 20 eindeutige Updates, Wiederherstellung mit Zeitstempel und Umfang', () => {
    expect(wpJobIssues({ action: 'plugin.update', slug: 'woocommerce' })).toBeNull();
    expect(wpJobIssues({ action: 'plugin.install', slug: '../etc' })).toMatch(/Slug/);
    expect(wpJobIssues({ action: 'updates', slugs: ['core', 'plugin:a', 'plugin:a'] })).toMatch(/eindeutige/);
    expect(wpJobIssues({ action: 'updates', slugs: ['theme:x; rm -rf /'] })).toMatch(/eindeutige/);
    expect(wpJobIssues({ action: 'restore', stamp: '20261204T101010Z', scope: 'database' })).toBeNull();
    expect(wpJobIssues({ action: 'restore', stamp: 'gestern', scope: 'all' })).toMatch(/Sicherung/);
    expect(wpJobSteps({ action: 'plugin.update', slug: 'shop' })).toEqual(['Sicherung: wp db export + wp-content → ~/cmx-backups/<Instanz>/<Zeit>', 'wp plugin update shop']);
    expect(wpJobSteps({ action: 'plugin.activate', slug: 'shop' })).toEqual(['wp plugin activate shop']);
  });

  it('Ausgabe: Sektionen, Plugins/Themes, debug.log nur 24 h ohne Serverpfade', () => {
    const now = Date.parse('2026-12-04T12:00:00Z');
    const out = [
      '', '@@CMX:version', '6.7.1', '@@CMX:core_updates', '[]',
      '@@CMX:plugins', JSON.stringify([{ name: 'shop', title: 'Shop', status: 'active', version: '1.0', update_version: '1.1' }, { name: 'Böse Name', status: 'active' }]),
      '@@CMX:themes', JSON.stringify([{ name: 'child', status: 'active', version: '1' }, { name: 'parent-t', status: 'parent', version: '2' }]),
      '@@CMX:php', '8.3.1', '@@CMX:disk', '100', '@@CMX:dbsize', '2048', '@@CMX:backups', '20261204T101010Z\nkaputt',
      '@@CMX:debuglog', '[04-Dec-2026 11:00:00 UTC] PHP Parse error:  syntax error in /srv/www/a/wp-content/x.php on line 3\n[01-Dec-2026 11:00:00 UTC] PHP Warning:  alt in /srv/www/a/y.php:1',
      '@@CMX:end', '',
    ].join('\n');
    expect(sections(out).get('php')).toBe('8.3.1');
    const st = parseStatus(out, '/srv/www/a', now);
    expect(st).toMatchObject({ wpVersion: '6.7.1', wpUpdate: null, phpVersion: '8.3.1', diskBytes: 100 * 1024 + 2048, backups: ['20261204T101010Z'] });
    expect(st.plugins).toEqual([{ slug: 'shop', name: 'Shop', version: '1.0', active: true, updateVersion: '1.1' }]);
    expect(st.themes.map((t) => t.active)).toEqual([true, true]);
    expect(st.errors).toEqual([{ at: '2026-12-04T11:00:00.000Z', level: 'fatal', message: 'syntax error', source: 'wp-content/x.php:3' }]);
    expect(phpErrors('kein Treffer', '/x', now)).toEqual([]);
    // mehrere Core-Updates (Unter- und Hauptversion): neueste anzeigen, wie „wp core update“ sie einspielt
    const multi = out.replace('@@CMX:core_updates\n[]', '@@CMX:core_updates\n' + JSON.stringify([{ version: '6.6.12' }, { version: '6.10' }, { version: '6.9.1' }]));
    expect(parseStatus(multi, '/srv/www/a', now).wpUpdate).toBe('6.10');
    expect(backupStamp(new Date('2026-12-04T10:11:12.345Z'))).toBe('20261204T101112Z');
  });

  it('Plugin: nur gequotete Parameter, Sicherung vor Änderungen, Fingerabdruck SHA-256', () => {
    const base = { installation: 'x', host_id: 1, fingerprint: null, instance: 'a'.repeat(32), path: "/srv/www/o'neil", backup_stamp: '20261204T101112Z' };
    const s = wordpressScript(validateWordPress({ ...base, action: 'plugin.update', slug: 'shop' })) as string;
    expect(s).toContain(`cd '/srv/www/o'\\''neil'`);
    expect(s.indexOf('db export')).toBeLessThan(s.indexOf("plugin update 'shop'"));
    expect(() => validateWordPress({ ...base, action: 'plugin.update', slug: 'a;b' })).toThrow();
    expect(() => validateWordPress({ ...base, action: 'status', path: '/srv/../etc' })).toThrow();
    expect(() => validateWordPress({ ...base, action: 'shell' })).toThrow();
    expect(hostFingerprint('00')).toBe('SHA256:bjQLnP+zepicpUTmu3gKLHiQHT+zNzh2hRGjBhevoB0');
  });
});
