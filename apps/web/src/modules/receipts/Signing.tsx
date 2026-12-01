import type { SigningStatus } from '@cmx/contracts';
import { Button, notify, ShieldCheck, SwitchField, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

let cache: { at: number; value: SigningStatus } | null = null;
/** Signaturstatus (kurz zwischengespeichert, damit nicht jede PDF einen Abruf auslöst). */
export function useSigningStatus() {
  const { api } = useApp();
  const [value, setValue] = useState<SigningStatus | null>(cache && Date.now() - cache.at < 10_000 ? cache.value : null);
  useEffect(() => {
    if (value) return;
    api.signing.status().then(
      (v) => ((cache = { at: Date.now(), value: v }), setValue(v)),
      () => setValue({ certificate: null, enabled: false }),
    );
  }, [api, value]);
  return value;
}
const remember = (v: SigningStatus) => (cache = { at: Date.now(), value: v });

/**
 * Altversion „PDF-Signatur (Zertifikat)“: eigenes Zertifikat erzeugen/erneuern, herunterladen und Signieren ein-/ausschalten.
 * Empfänger können das heruntergeladene Zertifikat in ihrem PDF-Programm als vertrauenswürdig hinterlegen.
 */
export function SigningSettings({ manage }: { manage: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [st, setSt] = useState<SigningStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.signing.status().then(setSt, (e) => notify.error('Signatur nicht verfügbar', errorMessage(e)));
  }, [api]);
  const run = async (fn: () => Promise<SigningStatus>, ok: string) => {
    setBusy(true);
    try {
      const v = await fn();
      remember(v);
      setSt(v);
      notify.success(ok);
    } catch (e) {
      notify.error('Aktion fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    if (!st?.certificate) return;
    const url = URL.createObjectURL(new Blob([st.certificate.pem], { type: 'application/x-pem-file' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cmx-signaturzertifikat.pem';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const c = st?.certificate;
  return (
    <section className="space-y-3" data-testid="signing-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <ShieldCheck size={18} className="text-[var(--accent)]" aria-hidden /> Digitale Signatur
      </h3>
      <p className="text-sm text-[var(--muted)]">
        Beleg-PDFs werden mit einem eigenen Zertifikat signiert. Nachträgliche Änderungen an der PDF werden dadurch erkennbar. Damit die Signatur beim Empfänger als vertrauenswürdig gilt, das Zertifikat herunterladen und weitergeben.
      </p>
      {!st ? null : c ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="signing-certificate">
          <dt className="text-[var(--muted)]">Inhaber</dt>
          <dd>{c.subject}</dd>
          <dt className="text-[var(--muted)]">Gültig</dt>
          <dd>
            {fmt.date(c.notBefore.slice(0, 10))} – {fmt.date(c.notAfter.slice(0, 10))}
          </dd>
          <dt className="text-[var(--muted)]">Fingerabdruck</dt>
          <dd className="font-mono text-xs break-all">{c.fingerprint}</dd>
        </dl>
      ) : (
        <p className="text-sm" data-testid="signing-none">
          Noch kein Signaturzertifikat.
        </p>
      )}
      {st ? (
        <div className="flex flex-wrap items-center gap-3">
          {manage ? (
            <Button size="sm" variant={c ? 'secondary' : 'primary'} isPending={busy} onPress={() => void run(() => api.signing.renew(), c ? 'Zertifikat erneuert' : 'Zertifikat erzeugt')} data-testid="signing-renew">
              {c ? 'Zertifikat erneuern' : 'Zertifikat erzeugen'}
            </Button>
          ) : null}
          {c ? (
            <Button size="sm" onPress={download} data-testid="signing-download">
              Zertifikat herunterladen
            </Button>
          ) : null}
          {c ? (
            <span data-testid="signing-enabled">
              <SwitchField label="Beleg-PDFs signieren" checked={st.enabled} isDisabled={!manage || busy} onChange={(on) => void run(() => api.signing.setEnabled(on), on ? 'Signatur eingeschaltet' : 'Signatur ausgeschaltet')} />
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
