/**
 * Website exportieren und importieren (Reiny 26.12.2026, Regel 134): genau zwei Bedienelemente. „Website exportieren“ steht
 * als Symbol ganz rechts in der Aktionsleiste der Instanz, „Website importieren“ im „+“ der Instanzliste.
 */
import { ApiError, SITE_FILE_EXT, sitePasswordIssue, type SiteExport } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Dialog, Download, IconButton, SelectField, TextField, useFormat } from '@cmx/core';
import { Spinner } from '@heroui/react';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { RecordLabel } from '../shared/RecordLabel';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
const size = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`);

/** Symbol in der Aktionsleiste mit Dialog: Kennwort → packen → herunterladen */
export function SiteExportButton({ instanceId, isDisabled }: { instanceId: string; isDisabled: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [saveErrors, setErrors] = useState<{ password?: string; repeat?: string; text?: string }>({});
  const errors = useLiveErrors(saveErrors, { password, repeat: [password, repeat] });
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<SiteExport | null>(null);
  useEffect(() => {
    if (job?.state !== 'running') return;
    let alive = true;
    const t = setTimeout(() => {
      api.siteTransfer.getExport(job.id).then(
        (x) => alive && setJob(x),
        // kurz nicht erreichbar: weiter fragen
        () => alive && setJob({ ...job }),
      );
    }, 1500);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [api, job]);
  const start = async () => {
    const issue = sitePasswordIssue(password);
    if (issue) return setErrors({ password: issue });
    if (password !== repeat) return setErrors({ repeat: 'Die beiden Kennwörter stimmen nicht überein.' });
    setErrors({});
    setBusy(true);
    try {
      setJob(await api.siteTransfer.startExport(instanceId, password));
      setPassword('');
      setRepeat('');
    } catch (e) {
      const reason = fieldError(e, 'password');
      setErrors(reason ? { password: reason } : { text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  const show = () => {
    // ein laufender oder fertiger Export bleibt, bis die Seite verlassen wird; ein gescheiterter beginnt neu
    if (job?.state === 'failed') setJob(null);
    setErrors({});
    setOpen(true);
  };
  return (
    <>
      <IconButton icon={Download} label="Website exportieren" isDisabled={isDisabled} onPress={show} data-testid="instance-site-export" />
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Website exportieren"
        testId="site-export-dialog"
        footer={
          <>
            <Button variant="ghost" onPress={() => setOpen(false)}>
              {job ? 'Schliessen' : 'Abbrechen'}
            </Button>
            {!job ? (
              <Button variant="primary" isPending={busy} onPress={() => void start()} data-testid="site-export-run">
                Exportieren
              </Button>
            ) : job.state === 'ready' ? (
              <Button variant="primary" icon={Download} onPress={() => saveFile(api.siteTransfer.exportUrl(job.id), job.fileName)} data-testid="site-export-download">
                Herunterladen
              </Button>
            ) : null}
          </>
        }
      >
        <div className="space-y-3 text-sm">
          {!job ? (
            <>
              <p>Die Website kommt mit allem in eine Datei, auch mit den Zugangsdaten. Das Kennwort schützt die Datei, und du brauchst es beim Importieren.</p>
              <TextField label="Kennwort" type="password" required value={password} onChange={setPassword} error={errors.password} hint="Mindestens 12 Zeichen. Es wird nirgends gespeichert." autoComplete="new-password" data-testid="site-export-password" />
              <TextField label="Kennwort wiederholen" type="password" required value={repeat} onChange={setRepeat} error={errors.repeat} autoComplete="new-password" data-testid="site-export-repeat" />
              {errors.text ? <p className="text-[var(--danger)]">{errors.text}</p> : null}
            </>
          ) : job.state === 'running' ? (
            <p className="flex items-center gap-2" aria-live="polite" data-testid="site-export-running">
              <Spinner size="sm" aria-label="läuft" /> {job.step || 'Datei wird fertiggestellt'} …
            </p>
          ) : job.state === 'ready' ? (
            <p data-testid="site-export-ready">
              {job.fileName} ist bereit ({size(job.bytes)}). Du kannst die Datei bis {fmt.dateTime(job.expiresAt)} herunterladen, danach wird sie hier gelöscht.
            </p>
          ) : (
            <p className="text-[var(--danger)]" data-testid="site-export-failed">
              {job.error}
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
function saveFile(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** Dateiauswahl (aus dem „+“ der Instanzliste) und Dialog mit Kennwort und Server; danach geht es in der neuen Instanz weiter */
export function useSiteImport(mod: string) {
  const { api } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [upload, setUpload] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [servers, setServers] = useState<{ value: string; label: string }[] | null>(null);
  const [serverId, setServerId] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { password, serverId });
  const pick = (f: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!f) return;
    setFile(f);
    setUpload(null);
    setPassword('');
    setErr(null);
    setServers(null);
    Promise.all(['Astro', 'WordPress'].map((t) => api.hosting.readyServers(t))).then(
      (r) => {
        const all = [...new Map(r.flat().map((s) => [s.id, s.name])).entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
        setServers(all);
        setServerId(all.length === 1 ? all[0]!.value : '');
      },
      (e) => (setServers([]), setErr(e)),
    );
  };
  const run = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      let id = upload;
      if (!id) {
        id = (await api.siteTransfer.upload(file, setPct)).id;
        // falsches Kennwort: die Datei muss nicht nochmals hochgeladen werden
        setUpload(id);
      }
      setPct(null);
      const r = await api.siteTransfer.importSite(id, { password, serverId });
      setFile(null);
      setPassword('');
      navigate(href(`instances/${r.instanceId}`, mod));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_found') setUpload(null);
      setErr(e);
    } finally {
      setPct(null);
      setBusy(false);
    }
  };
  const own = ['password', 'serverId'].some((f) => fieldError(err, f));
  return {
    open: () => input.current?.click(),
    view: (
      <>
        {/* ohne „accept“: iPhone und iPad blenden unbekannte Endungen sonst aus */}
        <input ref={input} type="file" hidden aria-label="Export-Datei wählen" onChange={(e) => pick(e.target.files?.[0])} data-testid="site-import-file" />
        <Dialog
          open={!!file}
          onClose={() => (busy ? undefined : setFile(null))}
          title="Website importieren"
          testId="site-import-dialog"
          footer={
            <>
              <Button variant="ghost" isDisabled={busy} onPress={() => setFile(null)}>
                Abbrechen
              </Button>
              <Button variant="primary" isPending={busy} isDisabled={!password || !serverId} onPress={() => void run()} data-testid="site-import-run">
                Importieren
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="[overflow-wrap:anywhere]" data-testid="site-import-name">
              {file ? `${file.name} (${size(file.size)})` : ''}
            </p>
            {file && !file.name.toLowerCase().endsWith(SITE_FILE_EXT) ? <p className="text-[var(--warning)]">Export-Dateien enden auf {SITE_FILE_EXT}.</p> : null}
            <TextField label="Kennwort der Datei" type="password" required value={password} onChange={setPassword} disabled={busy} error={fieldError(err, 'password')} autoComplete="off" data-testid="site-import-password" />
            <SelectField label={<RecordLabel kind="server" id={serverId}>Server</RecordLabel>} aria-label="Server" required value={serverId} onChange={(v) => setServerId(v ?? '')} options={servers ?? []} error={fieldError(err, 'serverId') ?? (servers && !servers.length ? 'Kein Server mit Status „Bereit“.' : undefined)} data-testid="site-import-server" />
            <p className="text-[var(--muted)]">Die Website startet zuerst unter einer Temp-Domain. Die alte läuft weiter, bis du hier „Auf Live übernehmen“ drückst.</p>
            {busy ? (
              <p aria-live="polite" data-testid="site-import-progress">
                {pct !== null && pct < 100 ? `Wird hochgeladen: ${pct} %` : 'Datei wird geprüft …'}
              </p>
            ) : null}
            {err && !own ? (
              <p className="text-[var(--danger)]" data-testid="site-import-error">
                {errorMessage(err)}
              </p>
            ) : null}
          </div>
        </Dialog>
      </>
    ),
  };
}
