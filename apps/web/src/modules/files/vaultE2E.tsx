import { createE2EVault, decryptE2EText, E2E_MIN_PASSPHRASE, E2EPassphraseError, rewrapE2EVault, unlockE2EVault, type VaultE2ESetup, type VaultItem } from '@cmx/contracts';
import { Button, Checkbox, ConfirmDialog, Dialog, KeyRound, Lock, notify, ShieldCheck, StatusChip, TextField } from '@cmx/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/* Entsperrter Datenschlüssel nur im Arbeitsspeicher dieses Tabs (Neuladen oder „Sperren“ verwirft ihn). */
let unlocked: CryptoKey | null = null;
const listeners = new Set<() => void>();
const setUnlocked = (k: CryptoKey | null) => {
  unlocked = k;
  listeners.forEach((l) => l());
};
export const useE2EKey = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => unlocked,
  );

/** Klartext-Titel der E2E-Einträge (nur entsperrt); sonst Platzhalter. */
export function useE2ETitles(items: VaultItem[] | null | undefined) {
  const key = useE2EKey();
  const [titles, setTitles] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    if (!key || !items) return setTitles({});
    Promise.all(items.filter((i) => i.e2e).map(async (i) => [i.id, await decryptE2EText(key, i.title, 'title').catch(() => 'Nicht lesbar (anderer Schlüssel)')] as const)).then((pairs) => alive && setTitles(Object.fromEntries(pairs)));
    return () => {
      alive = false;
    };
  }, [key, items]);
  return (it: VaultItem) => (it.e2e ? titles[it.id] ?? 'Verschlüsselter Eintrag' : it.title);
}

/**
 * Altversion „Tresor mit Ende-zu-Ende-Verschlüsselung“ (Entscheid 01.12.2026): Passphrase nur im Browser.
 * Geht sie verloren, sind die E2E-Inhalte unwiederbringlich verloren – auch für die Administration.
 */
export function VaultE2EPanel({ writable, onChanged, bare }: { writable: boolean; onChanged: () => void; bare?: boolean }) {
  const { api } = useApp();
  const key = useE2EKey();
  const [setup, setSetup] = useState<VaultE2ESetup | null | undefined>(undefined);
  const [mode, setMode] = useState<null | 'create' | 'change'>(null);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [ack, setAck] = useState(false);
  const [unlockPass, setUnlockPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reset, setReset] = useState(false);
  const load = () => api.vault.e2e.get().then(setSetup, (e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const close = () => (setMode(null), setPass(''), setPass2(''), setAck(false), setError(''));
  const passIssue = pass && pass.length < E2E_MIN_PASSPHRASE ? `Mindestens ${E2E_MIN_PASSPHRASE} Zeichen.` : pass2 && pass !== pass2 ? 'Die Passphrasen stimmen nicht überein.' : '';
  const ready = pass.length >= E2E_MIN_PASSPHRASE && pass === pass2 && (mode === 'change' || ack);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'create') {
        const { setup: s, key: k } = await createE2EVault(pass);
        setSetup(await api.vault.e2e.save(s));
        setUnlocked(k);
        notify.success('Ende-zu-Ende-Tresor eingerichtet', 'Neue Einträge können jetzt im Browser verschlüsselt werden.');
      } else if (mode === 'change' && key && setup) {
        setSetup(await api.vault.e2e.save(await rewrapE2EVault(key, pass), setup.version));
        notify.success('Passphrase geändert');
      }
      close();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const unlock = async () => {
    if (!setup) return;
    setBusy(true);
    setError('');
    try {
      setUnlocked(await unlockE2EVault(unlockPass, setup));
      setUnlockPass('');
    } catch (e) {
      setError(e instanceof E2EPassphraseError ? 'Passphrase ist falsch.' : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (setup === undefined) return null;
  return (
    <div className={bare ? 'text-sm space-y-3' : 'cmx-card p-4 mb-4 text-sm space-y-3'} data-testid="vault-e2e">
      <div className="flex flex-wrap items-center gap-2">
        <KeyRound size={18} className="text-[var(--accent)]" aria-hidden />
        <span className="font-semibold">Ende-zu-Ende-Verschlüsselung</span>
        {setup ? key ? <StatusChip tone="success">Entsperrt</StatusChip> : <StatusChip tone="neutral">Gesperrt</StatusChip> : <StatusChip tone="neutral">Nicht eingerichtet</StatusChip>}
      </div>
      <p className="text-[var(--muted)]">
        Mit einer Passphrase verschlüsselt der Browser Titel und Inhalt, bevor sie gespeichert werden. Niemand ausser dir kann sie lesen – auch keine Administration. <strong>Geht die Passphrase verloren, sind diese Einträge unwiederbringlich verloren.</strong>
      </p>
      {!setup ? (
        writable ? (
          <Button size="sm" variant="primary" icon={ShieldCheck} onPress={() => setMode('create')} data-testid="e2e-setup">
            Ende-zu-Ende einrichten
          </Button>
        ) : null
      ) : !key ? (
        <div className="flex flex-wrap items-end gap-2">
          <TextField label="Passphrase" type="password" className="w-72" value={unlockPass} onChange={setUnlockPass} onKeyDown={(e) => e.key === 'Enter' && void unlock()} autoComplete="current-password" data-testid="e2e-unlock-pass" />
          <Button size="sm" variant="primary" icon={Lock} isPending={busy} isDisabled={!unlockPass} onPress={() => void unlock()} data-testid="e2e-unlock">
            Entsperren
          </Button>
          {writable ? (
            <Button size="sm" variant="ghost" onPress={() => setReset(true)} data-testid="e2e-reset">
              Passphrase vergessen …
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={Lock} onPress={() => setUnlocked(null)} data-testid="e2e-lock">
            Sperren
          </Button>
          {writable ? (
            <Button size="sm" onPress={() => setMode('change')} data-testid="e2e-change">
              Passphrase ändern
            </Button>
          ) : null}
        </div>
      )}
      {error && !mode ? (
        <p role="alert" className="text-[var(--danger)]" data-testid="e2e-error">
          {error}
        </p>
      ) : null}

      <Dialog
        open={!!mode}
        onClose={close}
        title={mode === 'create' ? 'Ende-zu-Ende-Tresor einrichten' : 'Passphrase ändern'}
        testId="e2e-dialog"
        footer={
          <>
            <Button onPress={close}>Abbrechen</Button>
            <Button variant="primary" isPending={busy} isDisabled={!ready} onPress={() => void submit()} data-testid="e2e-submit">
              {mode === 'create' ? 'Einrichten' : 'Ändern'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <TextField label={mode === 'create' ? 'Passphrase' : 'Neue Passphrase'} type="password" value={pass} onChange={setPass} autoComplete="new-password" hint={`Mindestens ${E2E_MIN_PASSPHRASE} Zeichen; ein Satz aus mehreren Wörtern ist sicher und merkbar.`} data-testid="e2e-pass" />
          <TextField label="Passphrase wiederholen" type="password" value={pass2} onChange={setPass2} autoComplete="new-password" error={passIssue || undefined} data-testid="e2e-pass2" />
          {mode === 'create' ? (
            <Checkbox label="Mir ist klar: Ohne Passphrase sind die verschlüsselten Einträge verloren – niemand kann sie wiederherstellen." checked={ack} onChange={setAck} data-testid="e2e-ack" />
          ) : (
            <p className="text-sm text-[var(--muted)]">Die Einträge bleiben erhalten; nur der Schlüssel wird mit der neuen Passphrase neu verpackt.</p>
          )}
          {error ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error}
            </p>
          ) : null}
        </div>
      </Dialog>
      <ConfirmDialog
        open={reset}
        title="Ende-zu-Ende-Tresor zurücksetzen?"
        message="Ohne Passphrase lassen sich die verschlüsselten Einträge nicht mehr öffnen. Beim Zurücksetzen werden alle Ende-zu-Ende-Einträge endgültig gelöscht; normale Tresoreinträge bleiben erhalten."
        confirmLabel="Endgültig löschen und zurücksetzen"
        danger
        onClose={() => setReset(false)}
        onConfirm={async () => {
          try {
            const r = await api.vault.e2e.reset();
            setUnlocked(null);
            setSetup(null);
            notify.success('Zurückgesetzt', `${r.removed} verschlüsselte Einträge gelöscht.`);
            onChanged();
          } catch (e) {
            notify.error('Zurücksetzen fehlgeschlagen', errorMessage(e));
          }
          setReset(false);
        }}
      />
    </div>
  );
}
