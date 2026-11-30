import type { Credential, CredentialInput, Instance, Server } from '@cmx/contracts';
import { Button, Checkbox, Copy, Dialog, Eye, EyeOff, FormGrid, IconButton, notify, NumberField, SelectField, ShieldCheck, TextArea, TextField, type ColumnDef } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useUserName } from '../../app/context';
import { errorMessage, useDraftBaseline } from '../../app/hooks';
import { useRoute } from '../../app/router';
import { ResourceListPage } from '../shared/ResourceListPage';

/**
 * Zugangsdaten zu Servern und Instanzen (Entscheidungen O10/O14, 27.11.2026).
 * Sichtbar für Besitzer, Admins und gezielt freigegebene Benutzer; ändern nur der Besitzer.
 * Das Passwort kommt nur auf ausdrücklichen Abruf (Anzeigen/Kopieren) und jeder Abruf wird protokolliert.
 */
const EMPTY: CredentialInput = { title: '', serverId: null, instanceId: null, username: '', address: '', port: null, notes: '', sharedWithUserIds: [], password: null };

export function CredentialsPage() {
  const { api } = useApp();
  const userName = useUserName();
  const route = useRoute();
  const [edit, setEdit] = useState<Credential | 'new' | null>(null);
  const [k, setK] = useState(0);
  const [servers, setServers] = useState<Server[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  useEffect(() => {
    Promise.all([api.servers.list({ page: 1, pageSize: 500 }), api.instances.list({ page: 1, pageSize: 500 })]).then(
      ([s, i]) => (setServers(s.items), setInstances(i.items)),
      () => undefined,
    );
  }, [api]);
  // Direktlink aus Suche/Papierkorb: #/credentials?id=…
  const deepId = route.params.get('id');
  useEffect(() => {
    if (deepId) api.credentials.get(deepId).then(setEdit, () => undefined);
  }, [api, deepId]);
  const target = (c: Credential) => servers.find((s) => s.id === c.serverId)?.name ?? instances.find((i) => i.id === c.instanceId)?.name ?? '';
  const copy = async (c: Credential) => {
    try {
      const { password } = await api.credentials.reveal(c.id, 'copy');
      await navigator.clipboard?.writeText(password);
      notify.success('Passwort kopiert', 'Der Abruf wurde protokolliert.');
    } catch (e) {
      notify.error('Kopieren fehlgeschlagen', errorMessage(e));
    }
  };
  const columns: ColumnDef<Credential>[] = [
    { key: 'title', label: 'Bezeichnung', width: 220, primary: true, render: (c) => c.title },
    { key: 'target', label: 'Server / Instanz', width: 200, render: target },
    { key: 'username', label: 'Benutzername', width: 170, filter: 'none', sortable: false, render: (c) => c.username },
    { key: 'address', label: 'Adresse', width: 230, filter: 'none', sortable: false, render: (c) => c.address },
    { key: 'owner', label: 'Besitzer', width: 160, render: (c) => userName(c.ownerUserId) + (c.sharedWithUserIds.length ? ` · ${c.sharedWithUserIds.length} Freigabe(n)` : '') },
  ];
  return (
    <>
      <div className="cmx-card p-4 mb-4 flex items-start gap-3 text-sm" data-testid="credentials-info">
        <ShieldCheck size={18} className="mt-0.5 text-[var(--accent)]" aria-hidden />
        <p className="text-[var(--muted)]">Zugangsdaten werden verschlüsselt gespeichert. Sichtbar für Besitzer, Administratoren und gezielt freigegebene Personen. Jeder Abruf eines Passworts wird protokolliert.</p>
      </div>
      <ResourceListPage<Credential>
        listKey="credentials"
        pageKey="credentials"
        perm="credentials"
        entity="credential"
        service={api.credentials}
        columns={columns}
        rowLabel={(c) => c.title}
        onOpen={setEdit}
        onNew={() => setEdit('new')}
        reloadKey={k}
        extraRowActions={(c) => (c.hasPassword ? [{ key: 'copy-password', label: 'Passwort kopieren', icon: Copy, onAction: () => void copy(c) }] : [])}
      />
      <CredentialDialog value={edit} onNew={() => setEdit('new')} servers={servers} instances={instances} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), setK((x) => x + 1))} />
    </>
  );
}

function CredentialDialog({ value, onNew, servers, instances, onClose, onSaved }: { value: Credential | 'new' | null; onNew: () => void; servers: Server[]; instances: Instance[]; onClose: () => void; onSaved: () => void }) {
  const { api, session, users } = useApp();
  const can = useCan();
  const userName = useUserName();
  const [d, setD] = useState<CredentialInput>(EMPTY);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const rec = value && value !== 'new' ? value : null;
  const base = useDraftBaseline(d);
  const load = (r: Credential | null) => {
    setErr('');
    setErrs({});
    setRevealed(null);
    const next = r ? { title: r.title, serverId: r.serverId, instanceId: r.instanceId, username: r.username, address: r.address, port: r.port, notes: r.notes, sharedWithUserIds: r.sharedWithUserIds, password: null } : EMPTY;
    setD(next);
    base.mark(next);
  };
  useEffect(() => {
    if (!value) return;
    load(rec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const ro = !can('credentials.write') || (rec !== null && !rec.canEdit);
  const reveal = async () => {
    if (!rec) return;
    if (revealed !== null) return setRevealed(null);
    try {
      setRevealed((await api.credentials.reveal(rec.id, 'show')).password);
    } catch (e) {
      notify.error('Anzeigen fehlgeschlagen', errorMessage(e));
    }
  };
  const copy = async () => {
    if (!rec) return;
    try {
      const { password } = await api.credentials.reveal(rec.id, 'copy');
      await navigator.clipboard?.writeText(password);
      notify.success('Passwort kopiert', 'Der Abruf wurde protokolliert.');
    } catch (e) {
      notify.error('Kopieren fehlgeschlagen', errorMessage(e));
    }
  };
  const targetValue = d.serverId ? `s:${d.serverId}` : d.instanceId ? `i:${d.instanceId}` : null;
  const others = users.filter((u) => u.id !== (rec?.ownerUserId ?? session.user.id));
  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value === 'new' ? 'Neue Zugangsdaten' : ro ? 'Zugangsdaten' : 'Zugangsdaten bearbeiten'}
      onAdd={can('credentials.write') ? () => (value === 'new' ? load(null) : onNew()) : undefined}
      addLabel="Zugangsdaten: neu anlegen"
      dirty={base.dirty}
      size="lg"
      testId="credential-dialog"
      footer={
        <>
          <Button onPress={onClose}>{ro ? 'Schliessen' : 'Abbrechen'}</Button>
          {!ro ? (
            <Button
              variant="primary"
              isPending={busy}
              data-testid="credential-save"
              onPress={async () => {
                setBusy(true);
                setErr('');
                try {
                  await api.credentials.save({ id: rec?.id, expectedVersion: rec?.version, data: d });
                  notify.success('Zugangsdaten gespeichert');
                  onSaved();
                } catch (e) {
                  const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
                  setErrs(Object.fromEntries(fe.map((f) => [f.field, f.message])));
                  setErr(errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Speichern
            </Button>
          ) : null}
        </>
      }
    >
      {rec ? (
        <p className="text-xs text-[var(--muted)] mb-3" data-testid="credential-owner">
          Besitzer: {userName(rec.ownerUserId)}
          {!rec.canEdit ? ' · nur lesen' : ''}
        </p>
      ) : null}
      <FormGrid cols={2}>
        <TextField label="Bezeichnung" required value={d.title} onChange={(v) => setD({ ...d, title: v })} error={errs.title} disabled={ro} data-testid="credential-title" />
        <SelectField
          label="Server / Instanz"
          value={targetValue}
          onChange={(v) => setD({ ...d, serverId: v?.startsWith('s:') ? v.slice(2) : null, instanceId: v?.startsWith('i:') ? v.slice(2) : null })}
          options={[...servers.map((s) => ({ value: `s:${s.id}`, label: `Server · ${s.name}` })), ...instances.map((i) => ({ value: `i:${i.id}`, label: `Instanz · ${i.name}` }))]}
          isDisabled={ro}
          data-testid="credential-target"
        />
        <TextField label="Benutzername" value={d.username} onChange={(v) => setD({ ...d, username: v })} disabled={ro} autoComplete="off" data-testid="credential-username" />
        {rec?.hasPassword ? (
          <TextField
            label="Passwort"
            value={revealed ?? '••••••••••••'}
            onChange={() => undefined}
            readOnly
            data-testid="credential-password-view"
            endContent={
              <span className="flex">
                <IconButton icon={revealed !== null ? EyeOff : Eye} label={revealed !== null ? 'Passwort verbergen' : 'Passwort anzeigen (wird protokolliert)'} size="sm" onPress={() => void reveal()} tooltip={false} data-testid="credential-reveal" />
                <IconButton icon={Copy} label="Passwort kopieren (wird protokolliert)" size="sm" onPress={() => void copy()} tooltip={false} />
              </span>
            }
          />
        ) : (
          <div />
        )}
        {!ro ? (
          <TextField
            label={rec?.hasPassword ? 'Neues Passwort' : 'Passwort'}
            type="password"
            autoComplete="new-password"
            hint={rec?.hasPassword ? 'Leer lassen, um das bisherige Passwort zu behalten.' : undefined}
            value={d.password ?? ''}
            onChange={(v) => setD({ ...d, password: v === '' ? null : v })}
            error={errs.password}
            data-testid="credential-password"
          />
        ) : null}
        <TextField label="Adresse (URL/Host)" value={d.address} onChange={(v) => setD({ ...d, address: v })} disabled={ro} data-testid="credential-address" />
        <NumberField label="Port" value={d.port} onChange={(v) => setD({ ...d, port: v })} error={errs.port} disabled={ro} />
      </FormGrid>
      <TextArea label="Notiz" className="mt-3" rows={3} value={d.notes} onChange={(v) => setD({ ...d, notes: v })} disabled={ro} />
      {!ro ? (
        <fieldset className="mt-4" data-testid="credential-shares">
          <legend className="text-sm font-medium mb-1">Freigeben für (nur lesen)</legend>
          {others.length ? (
            <div className="grid gap-1 sm:grid-cols-2">
              {others.map((u) => (
                <Checkbox
                  key={u.id}
                  label={u.displayName}
                  checked={d.sharedWithUserIds.includes(u.id)}
                  onChange={(v) => setD({ ...d, sharedWithUserIds: v ? [...d.sharedWithUserIds, u.id] : d.sharedWithUserIds.filter((x) => x !== u.id) })}
                />
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">Keine weiteren Benutzer vorhanden.</p>
          )}
          {errs.sharedWithUserIds ? <p className="text-sm text-[var(--danger)] mt-1">{errs.sharedWithUserIds}</p> : null}
        </fieldset>
      ) : null}
      {err ? (
        <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
          {err}
        </p>
      ) : null}
    </Dialog>
  );
}
