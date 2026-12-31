import { inPackages, packageNeed, PACKAGE_KEYS, PACKAGES, ramFits, withRequired, type AiSize, type PackageKey, type SystemPackagesOverview } from '@cmx/contracts';
import { AlertTriangle, Button, Checkbox, Dialog, ErrorState, LoadingState, notify, PageHeader, RadioGroup, StatusChip } from '@cmx/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { RunCard } from './SystemUpdates';

/**
 * System → Pakete (Regel 136, Reiny 27.12.2026, nur Administration): dieselbe Auswahl wie im Installer. Der Server
 * sichert zuerst, richtet neue Dienste ein oder hält abgewählte an (Daten bleiben); danach passen sich die Menüs an.
 */
const busyRun = (o: SystemPackagesOverview | null | undefined) => o?.run?.state === 'requested' || o?.run?.state === 'running';
const names = (list: PackageKey[]) => PACKAGES.filter((p) => list.includes(p.key)).map((p) => p.label).join(', ');
const LOADED = String(__CMX_VERSION__);
declare const __CMX_VERSION__: string;

export function SystemPackagesPage() {
  const { api } = useApp();
  const { value: o, setValue, status, error, reload } = useLoad<SystemPackagesOverview>(() => api.systemPackages.overview(), [api]);
  const [offline, setOffline] = useState(false);
  const [picked, setPicked] = useState<PackageKey[] | null>(null);
  const [pickedAi, setPickedAi] = useState<AiSize | null>(null);
  const [pickedVirus, setPickedVirus] = useState<boolean | null>(null);
  const [ask, setAsk] = useState(false);
  const [sending, setSending] = useState(false);
  const running = busyRun(o);

  // Während der Umstellung alle 3 s nachfragen (CMX One startet dabei kurz neu), danach einmal neu laden: neue Menüs
  const seen = useRef(false);
  useEffect(() => {
    const t = setInterval(() => {
      if (!running && document.hidden) return;
      api.systemPackages.overview().then((v) => (setValue(v), setOffline(false)), () => setOffline(true));
    }, running ? 3000 : 30_000);
    return () => clearInterval(t);
  }, [api, running, setValue]);
  useEffect(() => {
    if (running) return void (seen.current = true);
    if (!seen.current || o?.run?.target !== 'pakete') return;
    seen.current = false;
    if (o.run.state !== 'succeeded') return;
    notify.success('Pakete geändert', 'Die Menüs werden angepasst …');
    const t = setTimeout(() => window.location.reload(), 2000);
    return () => clearTimeout(t);
  }, [running, o]);

  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error' || !o) return <ErrorState title="Pakete nicht verfügbar" message={error} onRetry={reload} />;

  const sel = picked ?? o.packages;
  const ai: AiSize = pickedAi ?? o.ai ?? (ramFits(o.server.memMb, 16) ? 'gross' : 'klein');
  const on = sel.filter((k) => !o.packages.includes(k));
  const off = o.packages.filter((k) => !sel.includes(k));
  const aiChanged = !!o.ai && ai !== o.ai;
  const virus = pickedVirus ?? o.virus;
  const virusChanged = virus !== o.virus;
  const changed = on.length > 0 || off.length > 0 || aiChanged || virusChanged;
  // Nach einem Fehler lässt sich dieselbe Auswahl nochmals einrichten
  const retry = !changed && (o.run?.state === 'failed' || o.run?.state === 'unclear');
  const locked = !o.available || running || sending;
  const need = packageNeed(sel, ai);
  const all = sel.length === PACKAGE_KEYS.length;
  const by = all ? 'Alles' : need.by;
  // Platz zählt nur für Neues: Was schon läuft, hat ihn bereits belegt
  const newDisk = packageNeed(on, ai).disk;
  const ramOk = ramFits(o.server.memMb, need.ram);
  const diskOk = !on.length || o.server.diskFreeGb === null || o.server.diskFreeGb >= newDisk - 20;
  const problem = !ramOk ? `Server zu klein: ${by} braucht mindestens ${need.ram} GB RAM` : !diskOk ? `Zu wenig Platz: ${names(on)} braucht mindestens ${newDisk} GB frei` : null;
  // Rückfrage nur, wenn die Änderung mehr verlangt (Ausschalten entlastet einen kleinen Server)
  const risk = on.length || (aiChanged && ai === 'gross') ? problem : null;
  const small = !ramOk && ai === 'gross' && ramFits(o.server.memMb, packageNeed(sel, 'klein').ram) ? `Mit der kleinen KI reichen ${packageNeed(sel, 'klein').ram} GB.` : '';
  const toggle = (k: PackageKey, v: boolean) => setPicked(withRequired(v ? [...sel, k] : sel.filter((x) => x !== k)));

  const apply = async () => {
    setSending(true);
    try {
      setValue(await api.systemPackages.change(sel, ai, virus));
      setPicked(null);
      setPickedAi(null);
      setPickedVirus(null);
      setAsk(false);
      notify.success('Umstellung ausgelöst', 'Der Server beginnt in wenigen Sekunden.');
    } catch (e) {
      notify.error('Umstellung nicht möglich', errorMessage(e));
    } finally {
      setSending(false);
    }
  };
  const row = (key: string, label: string, text: string, right: string, checked: boolean, disabled: boolean, onChange: (v: boolean) => void) => (
    <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--border)] py-3 last:border-b-0" data-testid={`package-${key}`}>
      <PackageLine box={<Checkbox label={label} checked={checked} isDisabled={disabled} onChange={onChange} />} text={text} right={right} />
    </li>
  );

  return (
    <div data-testid="page-system-packages" className="space-y-4">
      <PageHeader title="Pakete" subtitle="Was auf diesem Server läuft. Beim Ausschalten bleiben alle Daten erhalten." />
      {!o.available && o.unavailableReason ? (
        <div className="cmx-card p-5" data-testid="packages-unavailable">
          <h2 className="text-[15px] font-semibold">Umschalten noch nicht möglich</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{o.unavailableReason}</p>
        </div>
      ) : null}
      <div className="cmx-card p-5">
        <ul>
          {row('all', 'Alles', 'Das komplette CMX One', `ab ${packageNeed(PACKAGE_KEYS, ai).ram} GB RAM`, all, locked, (v) => setPicked(v ? PACKAGE_KEYS : []))}
          <li className="border-b border-[var(--border)] py-3" data-testid="package-core">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <PackageLine box={<Checkbox label="Kern" checked isDisabled onChange={() => undefined} />} text="Anmeldung, Sicherung, Updates" right="immer dabei" />
            </div>
            {o.ai ? (
              <div className="mt-3 sm:pl-36" data-testid="packages-ai">
                <RadioGroup
                  label="Lokale KI"
                  className="[&>div]:items-start"
                  value={ai}
                  onChange={setPickedAi}
                  isDisabled={locked}
                  orientation="vertical"
                  options={[
                    { value: 'gross', label: 'Grosse KI – kann alles' },
                    { value: 'klein', label: 'Kleine KI – kann weniger, spart 4 GB RAM' },
                  ]}
                />
              </div>
            ) : null}
          </li>
          {row('virus', 'Virenschutz', 'Prüft hochgeladene Dateien und E-Mails', 'braucht 1 GB RAM', virus, locked, setPickedVirus)}
          {PACKAGES.map((p) =>
            row(p.key, p.label, p.key === 'business' && sel.includes('shop') ? `${p.text} (gehört zum Shop)` : p.text, `ab ${p.ram[ai]} GB RAM`, sel.includes(p.key), locked || (p.key === 'business' && sel.includes('shop')), (v) => toggle(p.key, v)),
          )}
        </ul>
      </div>
      <div className="cmx-card flex flex-wrap items-center gap-4 p-5">
        <dl className="grid min-w-0 flex-1 basis-72 grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-[var(--muted)]">Dieser Server</dt>
          <dd>
            {Math.round(o.server.memMb / 1000)} GB RAM · {o.server.cpus} Kerne{o.server.diskFreeGb !== null ? ` · ${o.server.diskFreeGb} GB frei` : ''}
          </dd>
          <dt className="text-[var(--muted)]">Deine Auswahl</dt>
          <dd data-testid="packages-verdict">
            {problem ? <StatusChip tone="warning">{problem}</StatusChip> : `passt, mindestens ${need.ram} GB RAM · ${need.cpu} Kerne`}
            {small ? <span className="block text-[var(--muted)]">{small}</span> : null}
            {!problem && o.server.cpus < need.cpu ? <span className="block text-[var(--muted)]">Läuft aber langsam: {need.cpu} Kerne wären nötig.</span> : null}
          </dd>
        </dl>
        <Button variant="primary" isDisabled={(!changed && !retry) || locked} onPress={() => setAsk(true)} data-testid="packages-apply">
          {retry ? 'Nochmals einrichten …' : 'Übernehmen …'}
        </Button>
      </div>
      {o.run ? <RunCard run={o.run} installed={LOADED} offline={offline} running={running} /> : null}
      <Dialog
        open={ask}
        onClose={() => !sending && setAsk(false)}
        title={retry ? 'Nochmals einrichten?' : 'Pakete ändern?'}
        testId="packages-confirm"
        footer={
          <>
            <Button onPress={() => setAsk(false)} isDisabled={sending}>
              {risk ? 'Zurück zur Auswahl' : 'Abbrechen'}
            </Button>
            <Button variant={risk ? 'danger' : 'primary'} onPress={() => void apply()} isPending={sending} data-testid="packages-confirm-start">
              {risk ? 'Trotzdem weiter' : 'Übernehmen'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          {on.length ? (
            <p>
              <b>Einschalten:</b> {names(on)}. Fehlt eine Adresse im DNS, bricht der Server ab und ändert nichts.
            </p>
          ) : null}
          {off.length ? (
            <p>
              <b>Ausschalten:</b> {names(off)}. Die Dienste halten an und die Menüs verschwinden. Alle Daten bleiben erhalten.
            </p>
          ) : null}
          {aiChanged ? (
            <p>
              <b>Lokale KI:</b> {ai === 'gross' ? 'Grosse KI' : 'Kleine KI'}. Das Modell wird neu geladen.
            </p>
          ) : null}
          {virusChanged ? (
            <p>
              <b>Virenschutz:</b> {virus ? 'Neue Dateien und E-Mails werden geprüft.' : 'Neue Dateien und E-Mails werden nicht mehr geprüft.'}
            </p>
          ) : null}
          {virusChanged && virus && !ramFits(o.server.memMb, 16) ? <Warn>Der Virenschutz belegt dauernd 1 GB RAM. Auf diesem Server kann er andere Dienste bremsen.</Warn> : null}
          {risk ? <Warn>{risk}. {small} KI kann langsam sein, Dienste können abstürzen.</Warn> : null}
          {off.includes('mail') ? (
            <Warn>Ohne Mail nimmt dieser Server keine E-Mails mehr an: Alles an deine Adressen kommt beim Absender zurück. Stelle den Empfang zuerst beim neuen Anbieter um{sel.includes('business') ? ' und trage dessen Postfach in den Einstellungen ein, damit deine Rechnungen weiter verschickt werden' : ''}.</Warn>
          ) : null}
          {off.includes('guard') ? <Warn>Ohne Guard überwacht CMX One deine Server nicht mehr. Die Programme dafür laufen auf den Kunden-Servern weiter, bis du sie dort entfernst.</Warn> : null}
          {off.some((k) => k === 'web' || k === 'guard') && !inPackages(['web', 'guard'], sel) ? <Warn>Server, Websites und das Terminal verschwinden aus CMX One. Die Websites selbst laufen weiter.</Warn> : null}
          <p className="text-[var(--muted)]">{on.length || off.length ? 'Der Server sichert zuerst alles. ' : ''}Das dauert einige Minuten, CMX One ist dabei kurz nicht erreichbar.</p>
        </div>
      </Dialog>
    </div>
  );
}

/** Zeile eines Pakets; am Handy steht die Beschreibung unter Name und Bedarf */
const PackageLine = ({ box, text, right }: { box: ReactNode; text: string; right: string }) => (
  <>
    <span className="flex-1 sm:w-32 sm:flex-none">{box}</span>
    <span className="order-last w-full text-sm text-[var(--muted)] sm:order-none sm:w-auto sm:flex-1">{text}</span>
    <span className="text-sm whitespace-nowrap text-[var(--muted)]">{right}</span>
  </>
);
const Warn = ({ children }: { children: ReactNode }) => (
  <p className="flex gap-2">
    <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[var(--warning)]" aria-hidden />
    <span>{children}</span>
  </p>
);
