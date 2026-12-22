import { afterEach, describe, expect, it } from 'vitest';
import { footerHooks, resetFooterCache } from '../../apps/server/src/platform/footer-services';
import { oidcLogin, setupOidc } from './oidc-helpers';

/** Gruppe je Tool (Reiny 21.12.2026, Regel 97): Fusszeile zeigt Nicht-Administratoren nur die Tools ihrer Gruppen. */
const links = { uptime: 'https://uptime.example.invalid', servers: 'https://beszel.example.invalid', mail: 'https://mail.example.invalid', webmail: 'https://webmail.example.invalid' };

describe('Gruppe je Tool (Regel 97)', () => {
  afterEach(() => {
    footerHooks.fetch = undefined;
    resetFooterCache();
  });

  it('Administration sieht alle Tools, andere nur die ihrer Tool-Gruppen; Gruppen gelten ab der nächsten Anmeldung', async () => {
    footerHooks.fetch = (async () => new Response(null, { status: 302 })) as typeof fetch;
    const { srv, idp } = await setupOidc({ extra: { serviceLinks: links } });
    const keys = async (groups: string[], sub: string) => {
      idp.nextClaims = { sub, groups, email: `${sub}@example.invalid` };
      const { c } = await oidcLogin(srv, idp);
      return (await c.api().integrations.status()).map((s) => s.key);
    };
    const admin = await keys(['cmx_admin'], 'admin1');
    expect(admin).toContain('uptime');
    expect(admin).toContain('patch'); // nicht installiert, für die Administration grau sichtbar
    expect(await keys(['cmx_member'], 'm1')).toEqual([]);
    expect(await keys(['cmx_member', 'cmx_tool_uptime', 'cmx_tool_patch'], 'm2')).toEqual(['uptime']);
    expect(await keys(['cmx_readonly', 'cmx_tool_mail'], 'r1')).toEqual(['mail', 'webmail']);
    // Gruppe in Pocket ID entfernt → nach der nächsten Anmeldung kein Tool mehr
    expect(await keys(['cmx_member'], 'm2')).toEqual([]);
    const row = (await srv.db.query(`SELECT oidc_groups FROM app_user WHERE oidc_subject = 'r1'`)).rows[0];
    expect(row.oidc_groups).toEqual(['cmx_tool_mail']);
  });
});
