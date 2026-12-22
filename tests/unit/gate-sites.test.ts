import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Schranke und Zugangsdaten (22.12.2026): Caddy sortiert Direktiven in einem Block selbst, „header“, „redir“ und
 * „rewrite“ laufen dabei vor „forward_auth“. Bis 1.0.45 bekam so jeder ohne Anmeldung das Cookie des Fleet-Administrators.
 * Wer neben forward_auth Zugangsdaten ausgibt, braucht darum einen route-Block mit forward_auth an erster Stelle.
 */
interface Node { line: string; children: Node[] }

function parse(text: string): Node {
  const root: Node = { line: '', children: [] };
  const stack = [root];
  // Skripte in Backticks können Klammern enthalten
  for (const raw of text.replace(/`[^`]*`/g, (m) => (m.includes('{file.') ? '{file.x}' : '``')).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line === '}') stack.pop();
    else {
      const node: Node = { line, children: [] };
      stack.at(-1)!.children.push(node);
      if (line.endsWith('{')) stack.push(node);
    }
  }
  expect(stack, 'Klammern nicht ausgeglichen').toHaveLength(1);
  return root;
}
const SECRET = /\{file\.|\{\$CMX_WAZUH_BASIC\}/;
/** Diese Direktiven setzt Caddy ohne route vor forward_auth */
const EARLY = /^(header|copy_response_headers|redir|rewrite|uri)\b/;

export function leaks(text: string): string[] {
  const out: string[] = [];
  const walk = (n: Node, gated: boolean) => {
    const auth = n.children.findIndex((c) => c.line.startsWith('forward_auth '));
    const ordered = /^route\b/.test(n.line);
    n.children.forEach((c, i) => {
      const early = auth >= 0 && (ordered ? i < auth : EARLY.test(c.line));
      const inside = gated || (auth >= 0 && !early);
      if (!c.children.length && SECRET.test(c.line) && !inside) out.push(c.line);
      walk(c, inside);
    });
  };
  walk(parse(text), false);
  return out;
}

const sites = readdirSync('deploy/services').map((d) => `deploy/services/${d}/site.caddy`).filter((f) => {
  try {
    return !!readFileSync(f);
  } catch {
    return false;
  }
});

describe('Zugangsdaten nur hinter der Schranke', () => {
  it.each(sites)('%s gibt vor der Anmeldung keine Zugangsdaten heraus', (f) => {
    expect(leaks(readFileSync(f, 'utf8'))).toEqual([]);
  });

  it('erkennt die Lücke bis 1.0.45 (header neben forward_auth ohne route)', () => {
    const block = (inner: string) => `x {\n\thandle /cmx-sso {\n${inner}\n\t}\n}`;
    const auth = 'forward_auth gate:4180 {\nuri /oauth2/auth\n}';
    const cookie = 'header Set-Cookie "__Host-token={file./run/cmx/t}"';
    expect(leaks(block(`${auth}\n${cookie}`))).toEqual([cookie]);
    expect(leaks(block(`route {\n${cookie}\n${auth}\n}`))).toEqual([cookie]);
    expect(leaks(block(`route {\n${auth}\n${cookie}\n}`))).toEqual([]);
  });

  it('nach dem Update enden die alten Sitzungen des Fleet-Administrators einmalig (up und update)', () => {
    const cmx = readFileSync('deploy/cmx.sh', 'utf8');
    expect(cmx.match(/^ {6}fleet_revoke \|\| true$/gm)).toHaveLength(2);
    expect(readFileSync('deploy/services/fleet/revoke.sh', 'utf8')).toMatch(/-X DELETE "\$I\/api\/v1\/fleet\/users\/\$id\/sessions"/);
  });
});
