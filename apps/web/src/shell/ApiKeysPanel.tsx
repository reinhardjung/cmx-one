import { API_KEY_SCOPE_TEXT, API_KEY_SCOPES, type ApiKey, type ApiKeyScope } from '@cmx/contracts';
import { useLiveErrors } from '../app/live-errors';
import { Button, ConfirmDialog, notify, SelectField, TextField, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { ADAPTER_KIND } from '../adapters';
import { useApp } from '../app/context';
import { errorMessage } from '../app/hooks';
import { CopyRow } from '../modules/files/WebDavAccess';

const EXPIRY = [
  { value: '30', label: '30 Tage' },
  { value: '90', label: '90 Tage' },
  { value: '365', label: '1 Jahr' },
  { value: 'none', label: 'Unbegrenzt' },
];

/** Eintrag für die Claude-App (Desktop) bzw. jeden MCP-Client, der lokale Server startet */
export const mcpClientConfig = (url: string, token: string) =>
  JSON.stringify({ mcpServers: { 'cmx-one': { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', `Authorization: Bearer ${token}`] } } }, null, 2);

/**
 * KI-Zugang: API-Schlüssel für die MCP-Schnittstelle /mcp. Claude (oder eine andere KI) arbeitet damit in CMX One
 * mit den Rechten dieses Benutzers – begrenzt auf lesen, anlegen (Belege als Entwurf) und freigegebene Auslieferungen.
 */
export function ApiKeysPanel() {
  const { api, session } = useApp();
  const fmt = useFormat();
  const [items, setItems] = useState<ApiKey[] | null>(null);
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<ApiKeyScope>('read');
  const [expiry, setExpiry] = useState('90');
  const [saveErrors, setErrors] = useState<Record<string, string>>({});
  const errors = useLiveErrors(saveErrors, { label, scope, expiresInDays: expiry });
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revoke, setRevoke] = useState<ApiKey | null>(null);
  const url = `${location.origin}/mcp`;
  const admin = session.user.role === 'admin';

  useEffect(() => {
    let alive = true;
    api.apiKeys.list().then(
      (r) => alive && setItems(r),
      () => alive && setItems([]),
    );
    return () => {
      alive = false;
    };
  }, [api]);

  const create = async () => {
    setBusy(true);
    setErrors({});
    try {
      const r = await api.apiKeys.create({ label, scope, expiresInDays: expiry === 'none' ? null : Number(expiry) });
      setCreated(r.token);
      setItems((x) => [r.item, ...(x ?? [])]);
      setLabel('');
    } catch (e) {
      const fe = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors ?? [];
      setErrors(fe.length ? Object.fromEntries(fe.map((f) => [f.field, f.message])) : { label: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="api-keys">
      <p className="text-sm text-[var(--muted)]">
        Die KI von CMX One ist der eingebaute KI-Assistent (lokales Qwen, Menü „KI“). Dieser Schlüssel ist nur für externe MCP-Programme gedacht und wirkt erst, wenn die Installation den externen Zugang einschaltet (CMX_MCP_EXTERNAL=1). Die KI
        arbeitet mit deinen Rechten. Löschen, Tresor, Zugangsdaten, Bank und Terminal sind gesperrt, Rechnungen entstehen nur als Entwurf und Auslieferungen brauchen deine Freigabe.
      </p>
      {ADAPTER_KIND === 'mock' ? (
        <p className="text-sm rounded-lg border border-[var(--border)] px-3 py-2" data-testid="api-keys-simulated">
          Frontend Edition: Schlüssel werden nur simuliert; die MCP-Schnittstelle gibt es erst mit dem Server.
        </p>
      ) : null}
      <CopyRow label="MCP-Adresse" value={url} testId="mcp-url" />
      {created ? (
        <div className="rounded-xl border border-[var(--accent)] p-3 space-y-3" data-testid="api-key-created">
          <CopyRow label="API-Schlüssel" value={created} testId="api-key-token" />
          <CopyRow label="Eintrag für die Claude-App (claude_desktop_config.json)" value={mcpClientConfig(url, created)} testId="api-key-config" />
          <p className="text-xs text-[var(--muted)]">Der Schlüssel wird nur einmal angezeigt. Im MCP-Programm (z. B. als Header „Authorization: Bearer …“) eintragen.</p>
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto] items-end">
        <TextField label="Bezeichnung" value={label} onChange={(v) => (setLabel(v), setErrors({}))} error={errors.label ?? null} placeholder="z. B. Claude MacBook" maxLength={80} data-testid="api-key-label" />
        <SelectField
          label="Rechte"
          value={scope}
          onChange={(v) => v && setScope(v as ApiKeyScope)}
          options={API_KEY_SCOPES.filter((s) => admin || s === 'read').map((s) => ({ value: s, label: API_KEY_SCOPE_TEXT[s] }))}
          data-testid="api-key-scope"
        />
        <SelectField label="Gültig" value={expiry} onChange={(v) => v && setExpiry(v)} options={EXPIRY} data-testid="api-key-expiry" />
        <Button variant="primary" isPending={busy} isDisabled={!label.trim()} onPress={() => void create()} data-testid="api-key-create">
          Schlüssel erstellen
        </Button>
      </div>
      {errors.scope || errors.expiresInDays ? (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {errors.scope ?? errors.expiresInDays}
        </p>
      ) : null}
      {items === null ? (
        <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
      ) : items.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm">
          {items.map((k) => (
            <li key={k.id} className="py-1.5 flex items-center gap-3" data-testid="api-key-item">
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">
                  {k.label} <code className="text-xs text-[var(--muted)]">{k.prefix}…</code>
                </div>
                <div className="text-xs text-[var(--muted)]">
                  {API_KEY_SCOPE_TEXT[k.scope]} · erstellt {fmt.dateTime(k.createdAt)} · {k.expiresAt ? `gültig bis ${fmt.date(k.expiresAt.slice(0, 10))}` : 'unbegrenzt'} ·{' '}
                  {k.lastUsedAt ? `zuletzt verwendet ${fmt.dateTime(k.lastUsedAt)}` : 'noch nicht verwendet'}
                </div>
              </div>
              <Button size="sm" variant="ghost" icon={Trash2} onPress={() => setRevoke(k)} aria-label={`${k.label} widerrufen`} data-testid="api-key-revoke">
                Widerrufen
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">Noch keine API-Schlüssel.</p>
      )}
      {revoke ? (
        <ConfirmDialog
          open
          title="API-Schlüssel widerrufen?"
          message={`Die KI mit „${revoke.label}“ verliert sofort den Zugang zu CMX One.`}
          confirmLabel="Widerrufen"
          danger
          onClose={() => setRevoke(null)}
          onConfirm={async () => {
            const k = revoke;
            setRevoke(null);
            try {
              await api.apiKeys.revoke(k.id);
              setItems((x) => (x ?? []).filter((i) => i.id !== k.id));
              notify.success('API-Schlüssel widerrufen');
            } catch (e) {
              notify.error('Widerrufen fehlgeschlagen', errorMessage(e));
            }
          }}
        />
      ) : null}
    </div>
  );
}
