import { createHmac } from 'node:crypto';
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
