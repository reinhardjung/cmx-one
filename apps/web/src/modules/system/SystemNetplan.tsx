import { mainDomain, PACKAGE_KEYS, type HostSecurity } from '@cmx/contracts';
import { Button, Copy, cx, Download, LoadingState, Network, notify, PageHeader, RadioGroup, SectionCard, SelectField, StatusChip, TextField } from '@cmx/core';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useApp, useCan } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { PAGE_TEXT } from '../../app/nav';
import { listAll } from '../projects/boards';
import { drawioXml, firewallKeys, firewallRules, isAddress, PLAN_SIZE, PLAN_VIEWS, planEdges, planNodes, SERVER_NAME, traces, VIEW_NODES, type EdgeColor, type FirewallKey, type NetplanData, type NodeKind, type PlanNode, type PlanView, type StatusInfo } from './netplan';

/**
 * System → Netzplan (Regel 187, Reiny 31.12.2026, nur Administration): zeigt diese Installation mit ihren echten Servern
 * und Zuständen. Die Seite liest nur; was gerade nicht abrufbar ist, steht ohne Zustand im Plan.
 */
const OFFICE_KEY = 'cmx-netzplan-buero';
const readOffice = () => {
  try {
    return localStorage.getItem(OFFICE_KEY) ?? '';
  } catch {
    return '';
  }
};
const ok = (text: string): StatusInfo => ({ tone: 'ok', text });
const warn = (text: string): StatusInfo => ({ tone: 'warn', text });

/** Sicherheitsstand eines oder mehrerer Server für ein Kästchen; undefined = nichts gelesen */
function part(list: { name: string; sec: HostSecurity | null }[], field: 'firewall' | 'crowdsec' | 'coraza', what: string): StatusInfo | undefined {
  const known = list.filter((x) => x.sec?.checkedAt && !['unknown', 'no_permission', ''].includes(x.sec[field]));
  if (!known.length) return undefined;
  const bad = known.filter((x) => !['active', 'installed'].includes(x.sec![field]));
  if (bad.length) return warn(`${what} läuft nicht${list.length > 1 ? `: ${bad.map((x) => x.name).join(', ')}` : ''}.`);
  return known.length < list.length ? warn(`${what} läuft auf ${known.length} von ${list.length} Servern. Die übrigen sind noch nicht geprüft: Server öffnen, Karte «Sicherheit».`) : ok(`${what} läuft.`);
}

export function SystemNetplanPage() {
  const { api, settings } = useApp();
  const can = useCan();
  const [office, setOffice] = useState(readOffice);
  const { value, status } = useLoad(async () => {
    const quiet = <T,>(p: Promise<T>) => p.catch(() => null);
    const [vpn, servers, scan, backup, ...ready] = await Promise.all([
      quiet(api.systemVpn.overview()),
      quiet(listAll(api.servers, {})),
      quiet(api.webscans.setup()),
      can('backup.read') ? quiet(api.backup.overview()) : null,
      quiet(api.hosting.readyServers('Astro')),
      quiet(api.hosting.readyServers('WordPress')),
    ]);
    const own = servers?.find((s) => s.own) ?? null;
    const ids = new Set([...ready.flatMap((r) => r ?? []), ...(vpn?.websites ?? [])].map((w) => w.id));
    const webs = (servers ?? []).filter((s) => ids.has(s.id) && !s.own).sort((a, b) => a.name.localeCompare(b.name, 'de-CH'));
    const security = async (s: { id: string; name: string }) => ({ name: s.name, sec: await quiet(api.hostSecurity.status(s.id)) });
    const [ownSec, webSec] = await Promise.all([own ? security(own) : null, Promise.all(webs.map(security))]);
    return { vpn, own, webs, scanner: scan?.scanner && scan.scanner.id !== own?.id ? scan.scanner : null, backup, ownSec, webSec, incomplete: !servers || !vpn };
  }, [api]);

  const officeOk = !office.trim() || isAddress(office);
  const data = useMemo<NetplanData | null>(() => {
    if (!value) return null;
    const { vpn, own, webs, scanner, backup, ownSec, webSec } = value;
    const mine = ownSec ? [ownSec] : [];
    const last = backup ? [...backup.snapshots].sort((a, b) => b.at.localeCompare(a.at))[0] : undefined;
    const old = !last || Date.now() - Date.parse(last.at) >= 48 * 3_600_000;
    return {
      domain: mainDomain(window.location.hostname),
      cmxIp: own?.ipAddress ?? '',
      officeIp: officeOk ? office.trim() : '',
      packages: settings.packages ?? [...PACKAGE_KEYS],
      shared: !!vpn?.shared,
      ownVpn: !vpn?.shared || !vpn.confirmed,
      vpnHost: vpn?.url ? vpn.url.replace('https://', '') : '',
      webs: webs.map((w) => ({ name: w.name, ip: w.ipAddress })),
      scanner: scanner && { name: scanner.name, ip: scanner.ipAddress },
      status: {
        one: ok('CMX One läuft, du bist gerade damit verbunden.'),
        ufw: part(mine, 'firewall', 'Die Firewall'),
        crowdsec: part(mine, 'crowdsec', 'CrowdSec'),
        caddy: part(mine, 'coraza', 'Die Web-Firewall'),
        ufww: part(webSec, 'firewall', 'Die Firewall'),
        crowdsecw: part(webSec, 'crowdsec', 'CrowdSec'),
        caddyw: part(webSec, 'coraza', 'Die Web-Firewall'),
        ...(vpn?.installed
          ? {
              [vpn.shared ? 'vpn' : 'netbird']: vpn.connected ? ok('Das VPN ist verbunden.') : warn('Das VPN ist nicht verbunden.'),
              termix: vpn.emergency ? warn('Der Notzugang ist gerade offen.') : vpn.locked ? ok('Nur über das VPN erreichbar.') : warn(vpn.off ? 'Die Sperre ist ausgeschaltet.' : 'Noch offen, bis sich dein erster Computer mit dem VPN verbindet.'),
            }
          : {}),
        scan: scanner ? (scanner.ready ? ok('Verbunden.') : warn('Muss neu verbunden werden.')) : undefined,
        s3: !backup ? undefined : !backup.configured ? warn('Noch nicht eingerichtet, siehe System → Backup.') : last && last.status !== 'ok' ? warn('Die letzte Sicherung ist fehlgeschlagen.') : old ? warn('Seit zwei Tagen keine neue Sicherung.') : ok('Die letzte Sicherung ist in Ordnung.'),
      },
    };
  }, [value, office, officeOk, settings.packages]);

  if (status === 'loading' || !data) return <LoadingState rows={8} />;
  const myIp = value?.vpn?.myIp;
  const changeOffice = (v: string) => {
    setOffice(v);
    try {
      localStorage.setItem(OFFICE_KEY, v.trim());
    } catch {
      /* privater Modus: gilt dann nur, solange die Seite offen ist */
    }
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([drawioXml(data)], { type: 'application/xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Netzplan${data.domain ? `-${data.domain}` : ''}.drawio`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div data-testid="page-system-netplan" className="space-y-4">
      <PageHeader
        title={PAGE_TEXT['system-netplan']!.title}
        subtitle={PAGE_TEXT['system-netplan']!.subtitle}
        actions={
          <Button icon={Download} onPress={save} data-testid="netplan-export">
            Für draw.io exportieren
          </Button>
        }
      />
      {value?.incomplete ? (
        <p className="cmx-card p-4 text-sm" data-testid="netplan-incomplete">
          Einige Angaben sind gerade nicht abrufbar. Der Plan ist darum nicht vollständig, lade die Seite später nochmals.
        </p>
      ) : null}
      <Plan data={data} />
      <SectionCard title="Anbieter-Firewall" icon={Network}>
        <div className="max-w-md">
          <TextField
            label="IP-Adresse deines Büros"
            value={office}
            onChange={changeOffice}
            error={officeOk ? undefined : 'Das ist keine gültige IP-Adresse.'}
            hint="Nur von dort geht SSH (Port 22) direkt auf den Server. Bleibt in diesem Browser gespeichert."
            autoComplete="off"
            data-testid="netplan-office"
          />
          {myIp && myIp !== office.trim() ? (
            <Button size="sm" className="mt-2" onPress={() => changeOffice(myIp)} data-testid="netplan-office-mine">
              {`Jetzige Adresse übernehmen (${myIp})`}
            </Button>
          ) : null}
        </div>
        <div className="mt-5 grid gap-6 xl:grid-cols-2">
          {firewallKeys(data).map((k) => (
            <Rules key={k} data={data} k={k} />
          ))}
        </div>
      </SectionCard>
    </div>
  );
}

const HEAD = ['Protokoll', 'Port', 'Quelle', 'Wofür'];
function Rules({ data, k }: { data: NetplanData; k: FirewallKey }) {
  const rules = firewallRules(data, k);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText([HEAD, ...rules].map((r) => r.join('\t')).join('\n'));
      notify.success('Regeln kopiert', SERVER_NAME[k]);
    } catch {
      notify.error('Kopieren nicht möglich', 'Markiere die Tabelle von Hand.');
    }
  };
  return (
    <div data-testid={`netplan-rules-${k}`} className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{SERVER_NAME[k]}</h3>
        <Button size="sm" variant="ghost" icon={Copy} onPress={() => void copy()} aria-label={`Regeln kopieren: ${SERVER_NAME[k]}`}>
          Kopieren
        </Button>
      </div>
      <div className="overflow-x-auto cmx-scrollbar-thin">
        <table className="w-full text-left text-sm">
          <thead className="text-[var(--muted)]">
            <tr className="border-b border-[var(--border)]">
              {HEAD.map((h) => (
                <th key={h} scope="col" className="py-1.5 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.join()} className="border-b border-[var(--border)] align-top last:border-b-0">
                {r.map((c, i) => (
                  <td key={HEAD[i]} className={cx('py-1.5 pr-3', i === 1 && 'whitespace-nowrap font-medium')}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const mix = (c: string) => `color-mix(in oklab, ${c} 13%, var(--surface))`;
const BOX: Record<NodeKind, [string, string]> = {
  actor: ['var(--accent)', 'none'], main: ['var(--accent)', 'none'], frame: ['var(--surface)', 'var(--field-border)'], firewall: [mix('var(--warning)'), 'var(--warning)'],
  web: [mix('var(--accent)'), 'var(--accent)'], vpn: [mix('var(--success)'), 'var(--success)'], plain: ['var(--surface-secondary)', 'var(--field-border)'],
};
const LINE: Record<EdgeColor, string> = { browser: 'var(--t-now)', vpn: 'var(--t-ok)', ports: 'var(--t-warn)', out: 'var(--t-dim)' };
const LEGEND: [EdgeColor, string][] = [['browser', 'Browser'], ['vpn', 'VPN und SSH'], ['ports', 'eigene Ports'], ['out', 'nach aussen']];
const cut = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);

function Plan({ data }: { data: NetplanData }) {
  const [view, setView] = useState<PlanView>('all');
  const [sel, setSel] = useState('cmx');
  const cases = traces(data);
  const [trace, setTrace] = useState(cases[0]!.key);
  const [step, setStep] = useState(0);
  const info = useRef<HTMLElement>(null);
  const nodes = useMemo(() => planNodes(data), [data]);
  const edges = useMemo(() => planEdges(data), [data]);
  const steps = (cases.find((c) => c.key === trace) ?? cases[0]!).steps;
  const down = view === 'down';
  const current = view === 'trace' ? steps[step]!.node : sel;
  const broken = (id: string) => down && (id === 'termix' || id === 'vpn' || (id === 'netbird' && !data.shared));
  const dimNode = (id: string) => (view === 'trace' ? id !== current && id !== 'cmx' : !!VIEW_NODES[view] && !VIEW_NODES[view]!.has(id));
  const dimEdge = (group?: string) => view === 'trace' || ((view === 'vpn' || view === 'customers') && group !== view);
  const choose = (id: string) => {
    if (view === 'trace') setView('all');
    setSel(id);
    // schmale Bildschirme: Die Erklärung steht unter dem Plan, dann dorthin rollen
    if (info.current && info.current.getBoundingClientRect().top > window.innerHeight - 160) info.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const press = (id: string) => ({
    role: 'button',
    tabIndex: 0,
    'aria-pressed': current === id,
    onClick: () => choose(id),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      choose(id);
    },
  });

  const box = (n: PlanNode) => {
    const st = data.status[n.id];
    const off = broken(n.id);
    const frame = n.kind === 'frame';
    const [fill, stroke] = off ? [mix('var(--danger)'), 'var(--danger)'] : BOX[n.kind];
    const white = n.kind === 'actor' || n.kind === 'main';
    const line = off ? (n.id === 'termix' ? 'gesperrt, bleibt zu' : 'ausgefallen') : n.line;
    const c = n.x + n.w / 2;
    const cy = n.y + n.h / 2;
    return (
      <g key={n.id} {...press(n.id)} data-node={n.id} aria-label={[n.title, line, st?.text].filter(Boolean).join(', ')} opacity={dimNode(n.id) ? 0.22 : 1} className="group cursor-pointer outline-none">
        <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={frame ? 12 : 8} style={{ fill, stroke: current === n.id ? 'var(--foreground)' : stroke, strokeWidth: current === n.id ? 2.6 : 1.4 }} className="group-focus-visible:[stroke-dasharray:6_3]" />
        {frame ? (
          <>
            <text x={n.x + 16} y={n.y + 22} fontSize={16} fontWeight={700} fill="var(--foreground)">{n.title}</text>
            <text x={n.x + n.w - 16} y={n.y + 22} fontSize={13} textAnchor="end" fill="var(--muted)">{cut(n.line, 34)}</text>
          </>
        ) : (
          <>
            <text x={c} y={cy - 3} fontSize={14} fontWeight={600} textAnchor="middle" fill={white ? '#fff' : 'var(--foreground)'}>{cut(n.title, Math.floor((n.w - 16) / 7.4))}</text>
            <text x={c} y={cy + 13} fontSize={12} textAnchor="middle" fill={white ? '#fff' : 'var(--muted)'}>{cut(line, Math.floor((n.w - 8) / 6.2))}</text>
          </>
        )}
        {st && !down ? (
          <>
            <circle cx={n.x + n.w - 5} cy={n.y + 5} r={8} style={{ fill: st.tone === 'ok' ? 'var(--t-ok)' : 'var(--t-warn)', stroke: 'var(--surface)', strokeWidth: 2 }} />
            <text x={n.x + n.w - 5} y={n.y + 9} fontSize={11} fontWeight={700} textAnchor="middle" fill="var(--surface)">{st.tone === 'ok' ? '✓' : '!'}</text>
          </>
        ) : null}
      </g>
    );
  };
  const title = (id: string) => (id.startsWith('fw') ? SERVER_NAME[id.slice(2) as FirewallKey] : (nodes.find((n) => n.id === id)?.title ?? ''));

  return (
    <div className="space-y-4">
      <RadioGroup variant="tabs" label="Ansicht" value={view} onChange={(v) => (setView(v), setStep(0), v === 'down' && setSel('cmx'))} options={PLAN_VIEWS.map((v) => ({ value: v.key, label: v.label }))} data-testid="netplan-views" />
      <div className="grid gap-4 min-[1400px]:grid-cols-[minmax(0,1fr)_280px] min-[1600px]:grid-cols-[minmax(0,1fr)_360px]">
        <div className="cmx-card h-fit overflow-x-auto p-2 cmx-scrollbar-thin">
          <svg viewBox={`10 4 ${PLAN_SIZE.w - 20} ${PLAN_SIZE.h - 8}`} className="block w-full min-w-[820px] select-none" role="group" aria-label="Netzplan" data-testid="netplan-svg">
            <defs>
              {[...Object.entries(LINE), ['off', 'var(--danger)']].map(([k, c]) => (
                <marker key={k} id={`np-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                  <path d="M0 0L10 5L0 10z" style={{ fill: c }} />
                </marker>
              ))}
            </defs>
            {nodes.filter((n) => n.kind === 'frame').map(box)}
            {edges.map((e) => {
              const off = down && e.viaVpn;
              const color = off ? 'var(--danger)' : LINE[e.color];
              const path = `M${e.points.map((p) => p.join(' ')).join('L')}`;
              const id = `e:${e.id}`;
              return (
                <g key={id} {...press(id)} data-edge={e.id} aria-label={`Verbindung ${title(e.from)} zu ${title(e.to)}${e.label ? `, ${e.label}` : ''}`} opacity={dimEdge(e.group) ? 0.15 : 1} className="group cursor-pointer outline-none">
                  <path d={path} fill="none" stroke="transparent" strokeWidth={16} />
                  <path d={path} fill="none" strokeLinejoin="round" strokeDasharray={off ? '7 5' : undefined} markerEnd={`url(#np-${off ? 'off' : e.color})`} style={{ stroke: color, strokeWidth: current === id ? 4 : 2.4 }} className="group-focus-visible:[stroke-width:4]" />
                  {e.label ? (
                    <text x={e.at[0]} y={e.at[1]} fontSize={13} fontWeight={600} style={{ fill: color, stroke: 'var(--surface)', strokeWidth: 4, paintOrder: 'stroke' }}>{e.label}</text>
                  ) : null}
                </g>
              );
            })}
            {nodes.filter((n) => n.kind !== 'frame').map(box)}
            {LEGEND.map(([c, t], i) => (
              <g key={c}>
                <rect x={20 + i * 150} y={812} width={26} height={5} rx={2} style={{ fill: LINE[c] }} />
                <text x={54 + i * 150} y={819} fontSize={13} fill="var(--muted)">{t}</text>
              </g>
            ))}
          </svg>
        </div>
        <aside ref={info} className="cmx-card h-fit scroll-mt-20 space-y-3 p-5 text-sm" aria-live="polite" data-testid="netplan-info">
          {view === 'trace' ? (
            <>
              <h2 className="text-lg font-semibold">Wer klopft an?</h2>
              <SelectField label="Beispiel" allowEmpty={false} value={trace} onChange={(v) => (setTrace(v ?? cases[0]!.key), setStep(0))} options={cases.map((c) => ({ value: c.key, label: c.title }))} data-testid="netplan-cases" />
              <ol className="list-decimal space-y-1.5 pl-5" data-testid="netplan-steps">
                {steps.slice(0, step + 1).map((s) => (
                  <li key={s.node}>
                    <b>{nodes.find((n) => n.id === s.node)?.title}:</b> {s.text} {s.end ? <StatusChip tone={s.end === 'ok' ? 'success' : 'danger'}>{s.end === 'ok' ? 'Erledigt' : 'Gestoppt'}</StatusChip> : null}
                  </li>
                ))}
              </ol>
              <div className="flex gap-2">
                <Button size="sm" variant="primary" isDisabled={step >= steps.length - 1} onPress={() => setStep(step + 1)} data-testid="netplan-next">
                  Weiter
                </Button>
                <Button size="sm" isDisabled={step === 0} onPress={() => setStep(step - 1)}>
                  Zurück
                </Button>
              </div>
            </>
          ) : down && sel === 'cmx' ? (
            <>
              <h2 className="text-lg font-semibold">Wenn das VPN ausfällt</h2>
              <p>CMX One läuft weiter, ebenso Websites, Shop und Mail. Die Technik bleibt zu.</p>
              <ol className="list-decimal space-y-1.5 pl-5">
                <li>Terminal, SSH und Verwaltung bleiben gesperrt.</li>
                <li>Der Server startet das VPN alle 10 Minuten neu. Nach 15 Minuten kommt ein Ticket.</li>
                <li>Hilft das nicht: System → VPN → «Notzugang öffnen». 30 Minuten offen, nur für deine Adresse.</li>
                <li>Als letzter Weg bleibt die Konsole beim Server-Anbieter.</li>
              </ol>
            </>
          ) : (
            <Info data={data} nodes={nodes} edges={edges} sel={sel} title={title} cut={down} />
          )}
        </aside>
      </div>
    </div>
  );
}

function Info({ data, nodes, edges, sel, title, cut: down }: { data: NetplanData; nodes: PlanNode[]; edges: ReturnType<typeof planEdges>; sel: string; title: (id: string) => string; cut: boolean }) {
  const edge = edges.find((e) => `e:${e.id}` === sel);
  if (edge)
    return (
      <>
        <h2 className="text-lg font-semibold">{`${title(edge.from)} zu ${title(edge.to)}`}</h2>
        {edge.label ? <p className="font-medium">{edge.label}</p> : null}
        {edge.info.map((t) => <p key={t}>{t}</p>)}
        {down && edge.viaVpn ? <StatusChip tone="danger">Beim Ausfall des VPN unterbrochen</StatusChip> : null}
      </>
    );
  const n = nodes.find((x) => x.id === sel) ?? nodes.find((x) => x.id === 'cmx')!;
  const st = data.status[n.id];
  const talks = edges.filter((e) => [e.from, e.to].some((id) => id === n.id || (!!n.fw && !n.id.startsWith('fw') && id === `fw${n.fw}`)));
  return (
    <>
      <h2 className="text-lg font-semibold break-words">{n.title}</h2>
      {n.line ? <p className="break-words text-[var(--muted)]">{n.line}</p> : null}
      {st ? (
        <p data-testid="netplan-status">
          <StatusChip tone={st.tone === 'ok' ? 'success' : 'warning'}>{st.tone === 'ok' ? 'In Ordnung' : 'Prüfen'}</StatusChip> {st.text}
        </p>
      ) : null}
      {n.info.map((t) => <p key={t}>{t}</p>)}
      {n.fw ? (
        <div>
          <h3 className="font-semibold">Offene Ports</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {firewallRules(data, n.fw).map((r) => (
              <li key={r.join()}>
                <b>{`${r[0]} ${r[1]}`}</b> {r[2] === 'alle' ? 'für alle' : `nur ${r[2]}`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {talks.length ? (
        <div>
          <h3 className="font-semibold">Wer spricht mit wem?</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {talks.map((e) => (
              <li key={e.id}>{`${title(e.from)} zu ${title(e.to)}${e.label ? `: ${e.label}` : ''}`}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
