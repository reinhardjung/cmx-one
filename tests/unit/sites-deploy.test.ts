/**
 * Online-Shop und Hilfeseite (22.12.2026): Beide gehören zum Standard. Auf blumio fehlten sie nach dem Update, weil nur
 * services/setup.sh sie eintrug. Seither richten up und Update sie selbst ein (wie den Forgejo-Runner); wer sie mit
 * CMX_NO_SHOP=1 bzw. CMX_NO_HELP=1 abgewählt hat, bekommt sie nicht zurück.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const cmx = readFileSync('deploy/cmx.sh', 'utf8');
const fn = (name: string) => cmx.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm'))?.[0] ?? '';

const run = (env: string, extra = '') => {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-sites-'));
  for (const sv of ['shop', 'help', 'karte', 'portal']) {
    mkdirSync(join(dir, 'services', sv), { recursive: true });
    writeFileSync(join(dir, 'services', sv, 'compose.yaml'), '');
  }
  writeFileSync(join(dir, '.env'), env);
  const setEnv = `set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\\n' "$1" "$2" >> .env; fi; }`;
  const out = execFileSync('bash', ['-euc', `${setEnv}\n${fn('sites_enable')}\nset -a; . ./.env; set +a\n${extra}\nsites_enable\nsites_enable`], { cwd: dir, encoding: 'utf8' });
  return { env: readFileSync(join(dir, '.env'), 'utf8').trim().split('\n'), out };
};

/** Seit Regel 181 (31.12.2026) ist CMX One selbst nie hinter der NetBird-Sperre */
const OFFEN = /^(?![\s\S]*\n\s*import (\/etc\/caddy\/vpn\/)?sperre)/;

describe('Online-Shop, Hilfeseite und Visitenkarten – bei Update von selbst', () => {
  it('wird bei up und Update aufgerufen', () => {
    expect(fn('sites_enable')).not.toBe('');
    expect(cmx.match(/^ +sites_enable \|\| true$/gm)).toHaveLength(2);
  });

  it('trägt fehlende Dienste und Adressen einmal ein', () => {
    const r = run('CMX_BASE_DOMAIN=blumio.ch\nCMX_SERVICES="gate git"\n');
    expect(r.env).toContain('CMX_SERVICES="gate git shop help karte portal"');
    expect(r.env).toContain('CMX_SHOP_HOST=shop.blumio.ch');
    expect(r.env).toContain('CMX_HELP_HOST=help.blumio.ch');
    expect(r.env).toContain('CMX_KARTE_HOST=karte.blumio.ch');
    expect(r.env).toContain('CMX_PORTAL_HOST=portal.blumio.ch');
    expect(r.out).toContain('Kundenportal (portal.blumio.ch) wird eingerichtet.');
    expect(r.out).toContain('Hilfeseite (help.blumio.ch) wird eingerichtet.');
    expect(r.out).toContain('Visitenkarten (karte.blumio.ch) wird eingerichtet.');
  });

  it('lässt Bestehendes und eigene Adressen stehen', () => {
    const r = run('CMX_BASE_DOMAIN=blumio.ch\nCMX_SERVICES="gate shop help karte portal"\nCMX_SHOP_HOST=laden.blumio.ch\n');
    expect(r.env).toContain('CMX_SERVICES="gate shop help karte portal"');
    expect(r.env).toContain('CMX_SHOP_HOST=laden.blumio.ch');
    expect(r.out).toBe('');
  });

  it('abgewählte Dienste bleiben aus, nie eingerichtete Installation bleibt unberührt', () => {
    const r = run('CMX_BASE_DOMAIN=blumio.ch\nCMX_SERVICES="gate"\nCMX_NO_SHOP=1\nCMX_NO_KARTE=1\nCMX_NO_PORTAL=1\n');
    expect(r.env).toContain('CMX_SERVICES="gate help"');
    expect(r.env.some((l) => l.startsWith('CMX_SHOP_HOST') || l.startsWith('CMX_KARTE_HOST') || l.startsWith('CMX_PORTAL_HOST'))).toBe(false);
    const n = run('CMX_BASE_DOMAIN=blumio.ch\n');
    expect(n.env).toEqual(['CMX_BASE_DOMAIN=blumio.ch']);
  });
});

describe('Visitenkarten – karte.<Domain> öffnet nur die Karte', () => {
  const site = readFileSync('deploy/services/karte/site.caddy', 'utf8');
  const re = new RegExp(site.match(/path_regexp karte (\S+)/)![1]!);
  it('nur lesend, nur vier Wege, alles andere 404', () => {
    expect(site).toContain('method GET HEAD');
    for (const p of ['/k7mq2xw9rtbn', '/lina-muster/foto', '/lina-muster/logo', '/lina-muster/kontakt.vcf']) expect(re.test(p), p).toBe(true);
    for (const p of ['/', '/api/v1/contacts', '/api/v1/card/x', '/lina-muster/', '/lina-muster/foto/x', '/lina-muster/../api', '/ab', '/index.html', '/lina-muster/kontakt_vcf']) expect(re.test(p), p).toBe(false);
    expect(site.match(/reverse_proxy/g)).toHaveLength(1);
    expect(site).toContain('respond 404');
  });
  it('liegt nicht hinter der NetBird-Sperre und nicht hinter der Anmeldung', () => {
    expect(site).not.toMatch(/import|forward_auth/);
  });
});

describe('Kundenportal (Regel 152) – portal.<Domain> öffnet nur die Seiten des Portals', () => {
  const site = readFileSync('deploy/services/portal/site.caddy', 'utf8');
  const get = new RegExp(site.match(/path_regexp seite (\S+)/)![1]!);
  const post = new RegExp(site.match(/path_regexp senden (\S+)/)![1]!);
  const id = '0b8f7c1e-1111-4222-8333-444455556666';
  it('feste Wege, der Pfad wird neu gesetzt, alles andere 404', () => {
    expect(site.match(/^\t\tmethod .*/gm)).toEqual(['\t\tmethod GET HEAD', '\t\tmethod POST']);
    expect(site.match(/rewrite \* .*/g)).toEqual(['rewrite * /api/v1/portal/{re.seite.1}?', 'rewrite * /api/v1/portal/{re.senden.1}?']);
    expect(site).toMatch(/max_size 8KB/);
    expect(site).toContain('respond 404');
    for (const p of ['/', '/logo', '/anmelden', `/anmelden/${id}`, `/firma/${id}`, `/rechnung/${id}`, `/rechnung/${id}/pdf`]) expect(get.test(p), p).toBe(true);
    for (const p of ['/api/v1/contacts', '/api/v1/portal/', '/login', '/firma', `/rechnung/${id}/x`, `/rechnung/${id}/../x`, '/rechnung/..%2f..%2fcontacts', '/abmelden', '/index.html']) expect(get.test(p), p).toBe(false);
    for (const p of ['/anmelden', `/anmelden/${id}`, '/abmelden']) expect(post.test(p), p).toBe(true);
    for (const p of ['/', `/rechnung/${id}`, '/api/v1/portal/anmelden', '/anmelden/x']) expect(post.test(p), p).toBe(false);
  });
  it('ohne Schranke und NetBird-Sperre; keine IP-Adresse im Protokoll, auch nicht bei Fehlern', () => {
    expect(site).not.toMatch(/^\s*(import|forward_auth|log)\b/m);
    expect(site).toMatch(/^\thandle_errors \{/m);
  });
  it('überlässt die Referrer-Policy der App: „no-referrer“ würde die Anmeldung abweisen', () => {
    expect(site).not.toMatch(/^\t\tReferrer-Policy/m);
  });
});

describe('Kundenseiten der QR-Aufkleber (Regel 148) – /artikel und /geraet öffnen nur diese Seiten', () => {
  const site = readFileSync('deploy/Caddyfile', 'utf8');
  const block = site.match(/@kundenseite \{[\s\S]*?handle @kundenseiteRest \{[\s\S]*?\n\t\}/)![0];
  const get = new RegExp(block.match(/path_regexp seite (\S+)/)![1]!);
  const post = new RegExp(block.match(/path_regexp hilfe (\S+)/)![1]!);
  it('Pfad wird aus geprüften Teilen neu gesetzt, POST nur für „Hilfe anfordern“, alles andere 404', () => {
    expect(site).toMatch(OFFEN);
    expect(block.match(/method .*/g)).toEqual(['method GET HEAD', 'method POST']);
    expect(block).toContain('rewrite * /{re.seite.1}/{re.seite.2}{re.seite.3}?{query}');
    expect(block).toContain('rewrite * /{re.hilfe.1}/{re.hilfe.2}/hilfe');
    expect(block).toMatch(/max_size 32KB/);
    expect(block).toMatch(/@kundenseiteRest path \/artikel\/\* \/geraet\/\*\n\thandle @kundenseiteRest \{\n\t\trespond 404/);
    const id = '0b8f7c1e-1111-4222-8333-444455556666';
    for (const p of ['/artikel/A-210', '/artikel/A-210/bild', '/artikel/A-210/logo', '/artikel/A-210/hilfe', `/artikel/A-210/datei/${id}`, '/geraet/INV-00012-0123456789ab', '/geraet/INV-00012-0123456789ab/hilfe']) expect(get.test(p), p).toBe(true);
    for (const p of ['/artikel', '/artikel/', '/artikel/A-210/', '/artikel/A-210/x', '/artikel/A-210/datei/x', '/artikel/../api', '/artikel/..', '/artikel/A%2fb', '/artikel/a b', `/artikel/a/datei/${id}/x`, '/api/v1/contacts', '/artikelx/A']) expect(get.test(p), p).toBe(false);
    expect(post.test('/artikel/A-210/hilfe')).toBe(true);
    for (const p of ['/artikel/A-210', `/artikel/A-210/datei/${id}`, '/artikel/A-210/hilfe/x', '/api/hilfe']) expect(post.test(p), p).toBe(false);
  });
});

describe('Netzscans (Regel 150) – /netscan öffnet nur Link, Skript, Ergebnis', () => {
  const site = readFileSync('deploy/Caddyfile', 'utf8');
  const block = site.match(/@netscanAlle path[\s\S]*?handle @netscanAlle \{[\s\S]*?\n\t\}/)![0];
  const get = new RegExp(block.match(/path_regexp netscan (\S+)/)![1]!);
  const post = new RegExp(block.match(/path_regexp netscanSenden (\S+)/)![1]!);
  it('ohne Zugriffsprotokoll, Pfad neu gesetzt, Hochladen begrenzt, alles andere 404', () => {
    expect(site).toMatch(OFFEN);
    expect(block).toContain('log_skip @netscanAlle');
    expect(site).toMatch(/SecRule REQUEST_URI "@beginsWith \/netscan\/" "[^"]*ctl:ruleEngine=Off"/);
    expect(block.match(/method .*/g)).toEqual(['method GET HEAD', 'method POST']);
    expect(block).toContain('rewrite * /netscan/{re.netscan.1}{re.netscan.2}\n');
    expect(block).toContain('rewrite * /netscan/{re.netscanSenden.1}{re.netscanSenden.2}\n');
    expect(block).toMatch(/max_size 50MB/);
    expect(block).toMatch(/handle @netscanAlle \{\n\t\trespond 404/);
    const id = '0b8f7c1e-1111-4222-8333-444455556666';
    for (const p of [`/netscan/${id}`, `/netscan/${id}/start`, `/netscan/${id}/skript`, `/netscan/ergebnis/${id}`, `/netscan/ergebnis/${id}/pdf`]) expect(get.test(p), p).toBe(true);
    for (const p of ['/netscan/', '/netscan/x', `/netscan/${id}/`, `/netscan/${id}/unterschrift`, `/netscan/${id}/../api`, `/netscan/${id}%2f..`, `/netscan/ergebnis/${id}/x`, '/api/v1/netscan']) expect(get.test(p), p).toBe(false);
    for (const p of [`/netscan/${id}/start`, `/netscan/${id}/ergebnis`, `/netscan/${id}/unterschrift`]) expect(post.test(p), p).toBe(true);
    for (const p of [`/netscan/${id}`, `/netscan/${id}/skript`, `/netscan/ergebnis/${id}`, `/netscan/ergebnis/${id}/pdf`]) expect(post.test(p), p).toBe(false);
  });
});

describe('Linux-PC aufnehmen (Regel 189) – /pc öffnet nur Skript und Anmeldung', () => {
  const site = readFileSync('deploy/Caddyfile', 'utf8');
  const block = site.match(/@pcAlle path[\s\S]*?handle @pcAlle \{[\s\S]*?\n\t\}/)![0];
  const get = new RegExp(block.match(/path_regexp pc (\S+)/)![1]!);
  const post = new RegExp(block.match(/path_regexp pcStart (\S+)/)![1]!);
  it('ohne Zugriffsprotokoll, Pfad neu gesetzt, alles andere 404', () => {
    expect(block).toContain('log_skip @pcAlle');
    expect(site).toMatch(/SecRule REQUEST_URI "@beginsWith \/pc\/" "[^"]*ctl:ruleEngine=Off"/);
    expect(block.match(/method .*/g)).toEqual(['method GET HEAD', 'method POST']);
    expect(block).toMatch(/handle @pcAlle \{\n\t\trespond 404/);
    const id = '0b8f7c1e-1111-4222-8333-444455556666';
    expect([`/pc/${id}`, `/pc/${id}/start`, '/pc/', `/pc/${id}/../api`, `/pc/${id}%2f..`].map((p) => [get.test(p), post.test(p)])).toEqual([[true, false], [false, true], [false, false], [false, false], [false, false]]);
  });
});

describe('Visitenkarten – one.<Domain>/user/<Name> öffnet nur die Karte', () => {
  const site = readFileSync('deploy/Caddyfile', 'utf8');
  const block = site.match(/@karte \{[\s\S]*?handle \/user\/\* \{[\s\S]*?\n\t\}/)![0];
  const re = new RegExp(block.match(/path_regexp karte (\S+)/)![1]!, 'u');
  it('nur lesend, nur vier Wege; der Pfad wird neu gesetzt, alles andere 404', () => {
    expect(site).toMatch(OFFEN);
    expect(block).toContain('method GET HEAD');
    // ohne das ginge /api/…/..%2f..%2fuser/x an der Sperre vorbei zur App
    expect(block).toContain('rewrite * /user/{re.karte.1}{re.karte.2}?{query}');
    expect(block).toContain('respond 404');
    for (const p of ['/user/reiny', '/user/Jürg.Müller', '/user/lina-muster-2/foto', '/user/reiny/logo', '/user/reiny/kontakt.vcf']) expect(re.test(p), p).toBe(true);
    for (const p of ['/user', '/user/', '/user/reiny/', '/user/reiny/x', '/user/../api', '/user/a?b', '/user/a%2fb', '/user/a b', '/api/v1/contacts', '/user/a/foto/x']) expect(re.test(p), p).toBe(false);
  });
});

describe('Rechnung online ansehen (Regel 151) – /beleg/<Code> öffnet nur die Rechnungsseite, ohne Protokoll', () => {
  const site = readFileSync('deploy/Caddyfile', 'utf8');
  const get = new RegExp(site.match(/path_regexp beleg (\S+)/)![1]!);
  const post = new RegExp(site.match(/path_regexp anzeigen (\S+)/)![1]!);
  const id = '0b8f7c1e-1111-4222-8333-444455556666';
  it('nur Seite, Logo, PDF und der Klick; alles andere 404', () => {
    for (const p of [`/beleg/${id}`, `/beleg/${id}/logo`, `/beleg/${id}/rechnung.pdf`, `/beleg/${id}/offerte.pdf`]) expect(get.test(p), p).toBe(true);
    for (const p of ['/beleg/', '/beleg/1', `/beleg/${id}/`, `/beleg/${id}/x`, `/beleg/${id}/rechnung_pdf`, `/beleg/${id}/../x`, '/api/v1/contacts']) expect(get.test(p), p).toBe(false);
    expect(post.test(`/beleg/${id}/anzeigen`)).toBe(true);
    expect(post.test(`/beleg/${id}`)).toBe(false);
    expect(site).toMatch(/handle \/beleg\/\* \{\n\t\trespond 404/);
  });
  it('von aussen erreichbar, ebenso «Online bezahlen» und die Rückmeldung von Payrexx', () => {
    expect(site).toMatch(OFFEN);
  });
  it('weder Zugriffsprotokoll noch Web-Firewall schreiben IP-Adresse und Link mit', () => {
    expect(site).toContain('log_skip /beleg/*');
    expect(site).toMatch(/SecRule REQUEST_URI "@beginsWith \/beleg\/" "[^"]*ctl:ruleEngine=Off"\n(?:\t+(?:#|SecRule).*\n)*\t+Include @coraza/);
  });
});

describe('Terminbuchung (Regel 190) – /termin/<Code> öffnet nur die Buchungsseite, ohne Protokoll', () => {
  const site = readFileSync('deploy/Caddyfile', 'utf8');
  const get = new RegExp(site.match(/path_regexp termin (\S+)/)![1]!);
  const post = new RegExp(site.match(/path_regexp buchen (\S+)/)![1]!);
  const id = '0b8f7c1e-1111-4222-8333-444455556666';
  it('nur Seite, Logo und Absenden; alles andere 404', () => {
    for (const p of [`/termin/${id}`, `/termin/${id}/logo`, '/termin/A-0001']) expect(get.test(p), p).toBe(true);
    for (const p of ['/termin/', `/termin/${id}/`, `/termin/${id}/x`, `/termin/${id}/../x`, '/termin/../api', '/termin/a%2fb', '/api/v1/contacts']) expect(get.test(p), p).toBe(false);
    expect(post.test(`/termin/${id}`)).toBe(true);
    expect(post.test(`/termin/${id}/logo`)).toBe(false);
    expect(site).toMatch(/handle \/termin\/\* \{\n\t\trespond 404/);
    expect(site).toMatch(/handle @terminBuchen \{[^@]*max_size 32KB/);
  });
  it('weder Zugriffsprotokoll noch Web-Firewall schreiben IP-Adresse und Link mit', () => {
    expect(site).toContain('log_skip /termin/*');
    expect(site).toMatch(/SecRule REQUEST_URI "@beginsWith \/termin\/" "[^"]*ctl:ruleEngine=Off"\n(?:\t+(?:#|SecRule).*\n)*\t+Include @coraza/);
  });
});
