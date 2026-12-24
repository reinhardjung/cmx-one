import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { loadServiceLinks } from '../../apps/server/src/config';
import { webmailToken } from '../../apps/server/src/routes/mail-dashboard';

const sso = { secret: 'x'.repeat(40), issuer: 'cmx-one' };
const part = (t: string, i: number) => JSON.parse(Buffer.from(t.split('.')[i]!, 'base64url').toString('utf8'));

describe('Webmail-Anmeldung über CMX (Bulwark-Übergabe)', () => {
  it('stellt ein HS256-Token mit den Pflichtangaben und kurzer Laufzeit aus', () => {
    const t = webmailToken(sso, 'anna@example.ch', 'u1', 1_000_000);
    expect(part(t, 0)).toEqual({ alg: 'HS256', typ: 'JWT' });
    const c = part(t, 1);
    expect(c).toMatchObject({ iss: 'cmx-one', iat: 1_000_000, exp: 1_000_120, mailbox: 'anna@example.ch', actor_user_id: 'u1' });
    expect(c.exp - c.iat).toBeLessThanOrEqual(300);
    expect(typeof c.jti).toBe('string');
    const [h, b, s] = t.split('.');
    expect(s).toBe(createHmac('sha256', sso.secret).update(`${h}.${b}`).digest('base64url'));
  });
  it('jedes Token ist einmalig (eigene jti)', () => {
    expect(part(webmailToken(sso, 'a@example.ch', 'u'), 1).jti).not.toBe(part(webmailToken(sso, 'a@example.ch', 'u'), 1).jti);
  });
  it('Mail-Symbol im Footer führt in die Verwaltung von Stalwart', () => {
    expect(loadServiceLinks({ CMX_MAIL_HOST: 'mail.example.ch', CMX_WEBMAIL_HOST: 'webmail.example.ch' })).toEqual({
      mail: 'https://mail.example.ch/admin',
      webmail: 'https://webmail.example.ch',
    });
  });
});

describe('Webmail-Anmeldeseite: Skript /cmx-sso.js (services/mail/site.caddy)', () => {
  const caddy = readFileSync('deploy/services/mail/site.caddy', 'utf8');
  const webmail = caddy.slice(caddy.indexOf('{$CMX_WEBMAIL_HOST} {'));
  const script = /respond `([^`]+)`/.exec(webmail)![1]!.replace('{$CMX_PUBLIC_ORIGIN}', 'https://one.example.ch');
  const CMX = 'https://one.example.ch/#/webmail-login';

  /** Ein Tab: jeder load() ist ein neuer Seitenaufruf, sessionStorage bleibt; liefert die Weiterleitungen dieser Seite */
  function tab() {
    const store = new Map<string, string>();
    let now = 1_000_000;
    return {
      wait: (ms: number) => void (now += ms),
      load(path: string, then?: (history: { pushState: (s: unknown, t: string, u: string) => void }) => void): string[] {
        const u = new URL(path, 'https://webmail.example.ch');
        const went: string[] = [];
        const location = { pathname: u.pathname, search: u.search, replace: (x: string) => void went.push(x) };
        const nav = (_s: unknown, _t: string, to: string) => {
          const n = new URL(to, u);
          location.pathname = n.pathname;
          location.search = n.search;
        };
        const history = { pushState: nav, replaceState: nav };
        const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
        runInNewContext(script, { location, history, sessionStorage, addEventListener: () => undefined, Date: { now: () => now } });
        then?.(history);
        return went;
      },
    };
  }

  it('leitet die Anmeldeseite zu CMX', () => {
    expect(tab().load('/login')).toEqual([CMX]);
    expect(tab().load('/de/login')).toEqual([CMX]);
    expect(tab().load('/')).toEqual([]);
  });

  it('Safari: springt das Webmail direkt nach der Übergabe zur Anmeldeseite zurück, öffnet es das Postfach statt des Formulars (24.12.2026)', () => {
    const t = tab();
    expect(t.load('/login')).toEqual([CMX]);
    t.wait(1500);
    expect(t.load('/?impersonated=1')).toEqual([]);
    expect(t.load('/login')).toEqual(['/']);
  });

  it('keine Schleife: hilft auch das nicht, bleibt das Formular stehen; nach 30 s beginnt es von vorne', () => {
    const t = tab();
    t.load('/login');
    t.load('/login');
    expect(t.load('/login')).toEqual([]);
    expect(t.load('/login')).toEqual([]);
    t.wait(31_000);
    expect(t.load('/login')).toEqual([CMX]);
  });

  it('verlässt die Seite nur einmal, auch wenn das Webmail währenddessen die Adresse ändert', () => {
    expect(tab().load('/login', (h) => h.pushState(null, '', '/de/login'))).toEqual([CMX]);
  });

  it('Formular bleibt über ?local=1 und bei einem Fehler erreichbar', () => {
    expect(tab().load('/login?local=1')).toEqual([]);
    expect(tab().load('/login?error=x')).toEqual([]);
  });
});
