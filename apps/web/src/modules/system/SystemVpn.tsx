import type { SystemVpnOverview, VpnWebsiteState } from '@cmx/contracts';
import { Button, Dialog, ErrorState, LoadingState, LockKeyhole, Network, notify, PageHeader, SectionCard, StatusChip, TextArea, useFormat, type Tone } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { RunCard } from './SystemUpdates';

/**
 * System → VPN (Regel 181, Reiny 31.12.2026, nur Administration): Zustand des VPN, Notzugang bei einem Ausfall und das
 * gemeinsame VPN für mehrere eigene Server. Die Seite braucht selbst kein VPN.
 */
declare const __CMX_VERSION__: string;
const LOADED = String(__CMX_VERSION__);
type Ask = 'open' | 'join' | 'leave';
const ASK: Record<Ask, { title: string; action: string; done: string; doneText: string }> = {
  open: { title: 'Notzugang öffnen?', action: 'Notzugang öffnen', done: 'Notzugang wird geöffnet', doneText: 'Das dauert einige Sekunden.' },
  join: { title: 'Dem gemeinsamen VPN beitreten?', action: 'Beitreten', done: 'Beitritt ausgelöst', doneText: 'Der Server prüft zuerst alles.' },
  leave: { title: 'Zurück zum eigenen VPN?', action: 'Zurück zum eigenen VPN', done: 'Wechsel ausgelöst', doneText: 'Das dauert etwa zwei Minuten.' },
};
const SITE: Record<VpnWebsiteState, [string, Tone]> = { ok: ['bereit', 'success'], prepare: ['offen', 'warning'], running: ['läuft', 'accent'], failed: ['fehlgeschlagen', 'danger'] };

export function SystemVpnPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const { value: o, setValue, status, error, reload } = useLoad<SystemVpnOverview>(() => api.systemVpn.overview(), [api]);
  const [offline, setOffline] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const running = o?.run?.state === 'requested' || o?.run?.state === 'running';
  const busy = running || !!o?.websites.some((w) => w.state === 'running');

  useEffect(() => {
    const t = setInterval(() => {
      if (!busy && document.hidden) return;
      api.systemVpn.overview().then((v) => (setValue(v), setOffline(false)), () => setOffline(true));
    }, busy ? 3000 : 30_000);
    return () => clearInterval(t);
  }, [api, busy, setValue]);

  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error' || !o) return <ErrorState title="VPN nicht verfügbar" message={error} onRetry={reload} />;

  const send = async (job: () => Promise<SystemVpnOverview>, title: string, text: string) => {
    setSending(true);
    try {
      setValue(await job());
      setAsk(null);
      notify.success(title, text);
      return true;
    } catch (e) {
      notify.error('Nicht möglich', errorMessage(e));
      return false;
    } finally {
      setSending(false);
    }
  };
  const confirm = async () => {
    if (!ask) return;
    const ok = await send(() => (ask === 'open' ? api.systemVpn.emergency(true) : ask === 'join' ? api.systemVpn.join(code) : api.systemVpn.leave()), ASK[ask].done, ASK[ask].doneText);
    if (ok && ask === 'join') setCode('');
  };
  const locked = !o.available || running || sending;
  const sitesOpen = o.websites.filter((w) => w.state !== 'ok');
  const head = <PageHeader title="VPN" subtitle="Terminal, Verwaltung der Dienste und SSH gibt es nur über das VPN. CMX One selbst geht immer ohne." />;
  if (!o.installed)
    return (
      <div data-testid="page-system-vpn" className="space-y-4">
        {head}
        <div className="cmx-card p-5" data-testid="vpn-missing">
          <h2 className="text-[15px] font-semibold">Noch kein Stand vom Server</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{o.unavailableReason ?? 'Das VPN ist auf diesem Server ausgeschaltet oder gerade erst eingerichtet. Schau in einigen Minuten nochmals.'}</p>
        </div>
      </div>
    );

  return (
    <div data-testid="page-system-vpn" className="space-y-4">
      {head}
      <SectionCard title="Zustand" icon={Network}>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-2 text-sm">
          <dt className="text-[var(--muted)]">VPN</dt>
          <dd data-testid="vpn-connection">{o.connected ? <StatusChip tone="success">verbunden</StatusChip> : <StatusChip tone="danger">{o.downSince ? `ausgefallen seit ${fmt.dateTime(o.downSince)}` : 'nicht verbunden'}</StatusChip>}</dd>
          <dt className="text-[var(--muted)]">Terminal und Verwaltung</dt>
          <dd data-testid="vpn-lock">
            {o.locked ? <StatusChip tone="success">nur über das VPN</StatusChip> : <StatusChip tone="warning">{o.off ? 'offen, Sperre ausgeschaltet' : 'offen, bis sich dein erster Computer verbindet'}</StatusChip>}
          </dd>
          <dt className="text-[var(--muted)]">Server</dt>
          <dd>{o.shared ? 'gemeinsamer VPN-Server' : 'eigenes VPN auf diesem Server'}</dd>
          {o.url ? (
            <>
              <dt className="text-[var(--muted)]">Adresse für die NetBird-App</dt>
              <dd className="break-all select-all" data-testid="vpn-url">
                {o.url}
              </dd>
            </>
          ) : null}
        </dl>
        {o.shared && !o.confirmed ? (
          <p className="mt-3 text-sm" data-testid="vpn-confirm-hint">
            Verbinde jetzt die NetBird-App auf deinem Computer mit dieser Adresse und öffne danach in CMX One ein Terminal. Erst dann schaltet dieser Server sein eigenes VPN ab.
          </p>
        ) : null}
        {!o.connected && o.downSince ? <p className="mt-3 text-sm text-[var(--muted)]">Der Server startet das VPN alle 10 Minuten selbst neu.</p> : null}
      </SectionCard>

      <SectionCard title="Notzugang" icon={LockKeyhole}>
        {o.emergency ? (
          <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="vpn-emergency">
            <p className="min-w-0 flex-1 basis-60">
              Offen bis <b>{fmt.dateTime(o.emergency.until)}</b>, nur für die Internet-Adresse {o.emergency.ip}.
            </p>
            <Button isDisabled={locked} onPress={() => void send(() => api.systemVpn.emergency(false), 'Notzugang wird geschlossen', 'Das dauert einige Sekunden.')} data-testid="vpn-emergency-close">
              Jetzt schliessen
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <p className="min-w-0 flex-1 basis-60 text-[var(--muted)]">Wenn das VPN ausfällt: öffnet Terminal, Verwaltung und SSH für 30 Minuten, nur für deine Internet-Adresse. Danach schliesst sich alles von selbst.</p>
            <Button variant="primary" isDisabled={locked || !o.locked} onPress={() => setAsk('open')} data-testid="vpn-emergency-open">
              Notzugang öffnen …
            </Button>
          </div>
        )}
      </SectionCard>

      <SectionCard title="Gemeinsames VPN" icon={Network}>
        <div className="space-y-4 text-sm">
          <p className="text-[var(--muted)]">
            {o.shared ? 'Dieser Server gehört zum gemeinsamen VPN.' : 'Nur für mehrere eigene Server: Ein eigener kleiner VPN-Server verbindet alle, und du brauchst in der NetBird-App nur noch eine Verbindung.'}
          </p>
          {o.websites.length ? (
            <div data-testid="vpn-websites">
              <h3 className="font-medium">{o.shared ? 'Website-Server aufnehmen' : '1. Website-Server vorbereiten'}</h3>
              <ul className="mt-1">
                {o.websites.map((w) => (
                  <li key={w.id} className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] py-2 last:border-b-0">
                    <span className="min-w-0 flex-1 truncate">{w.name}</span>
                    <StatusChip tone={SITE[w.state][1]}>{o.shared && w.state === 'ok' ? 'im VPN' : SITE[w.state][0]}</StatusChip>
                    {w.state === 'prepare' || w.state === 'failed' ? (
                      <Button size="sm" isDisabled={sending || running} onPress={() => void send(() => api.systemVpn.prepareWebsite(w.id), 'Gestartet', `${w.name}: Das dauert einige Minuten, die Websites laufen weiter.`)}>
                        {o.shared ? 'Aufnehmen' : 'Vorbereiten'}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {o.shared ? (
            <Button isDisabled={locked} onPress={() => setAsk('leave')} data-testid="vpn-leave">
              Zurück zum eigenen VPN …
            </Button>
          ) : (
            <div className="space-y-3">
              <TextArea label={`${o.websites.length ? '2. ' : ''}Beitrittscode vom VPN-Server`} rows={3} value={code} onChange={setCode} disabled={locked || sitesOpen.length > 0} autoComplete="off" spellCheck={false} className="font-mono" data-testid="vpn-code" />
              <Button variant="primary" isDisabled={locked || !code.trim() || sitesOpen.length > 0} onPress={() => setAsk('join')} data-testid="vpn-join">
                Beitreten …
              </Button>
              {sitesOpen.length ? <p className="text-[var(--muted)]">Zuerst müssen alle Website-Server bereit sein, sonst käme CMX One nach dem Wechsel nicht mehr auf sie.</p> : null}
            </div>
          )}
        </div>
      </SectionCard>
      {o.run ? <RunCard run={o.run} installed={LOADED} offline={offline} running={running} /> : null}

      <Dialog
        open={!!ask}
        onClose={() => !sending && setAsk(null)}
        title={ask ? ASK[ask].title : ''}
        testId="vpn-confirm"
        footer={
          <>
            <Button onPress={() => setAsk(null)} isDisabled={sending}>
              Abbrechen
            </Button>
            <Button variant="primary" isDisabled={ask === 'open' && !o.myIp} isPending={sending} onPress={() => void confirm()} data-testid="vpn-confirm-start">
              {ask ? ASK[ask].action : ''}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">{ask ? TEXT[ask](o) : null}</div>
      </Dialog>
    </div>
  );
}

const TEXT: Record<Ask, (o: SystemVpnOverview) => ReactNode> = {
  open: (o) =>
    o.myIp ? (
      <>
        <p>
          Terminal, Verwaltung und SSH gehen dann 30 Minuten ohne VPN, nur für deine Internet-Adresse <b>{o.myIp}</b>. Alle Geräte in deinem Netzwerk teilen diese Adresse.
        </p>
        <p className="text-[var(--muted)]">Schalte die NetBird-App auf deinem Computer aus, solange das VPN ausgefallen ist.</p>
      </>
    ) : (
      <p>Deine Internet-Adresse ist nicht erkennbar. Schalte die NetBird-App aus und lade die Seite neu.</p>
    ),
  join: () => (
    <>
      <p>Der Server prüft den neuen VPN-Server und tritt bei. Klappt etwas nicht, gilt der bisherige Stand weiter. Sein eigenes VPN läuft, bis dein Computer über das neue ankommt.</p>
      <p className="text-[var(--muted)]">CMX One ist kurz nicht erreichbar. Die Websites laufen weiter.</p>
    </>
  ),
  leave: (o) => (
    <>
      <p>Dieser Server schaltet sein eigenes VPN wieder ein. Danach verbindest du die NetBird-App wieder mit der alten Adresse{o.websites.length ? ' und bereitest die Website-Server nochmals vor' : ''}.</p>
      <p className="text-[var(--muted)]">CMX One ist kurz nicht erreichbar. Die Websites laufen weiter.</p>
    </>
  ),
};
