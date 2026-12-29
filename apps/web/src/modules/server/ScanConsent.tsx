import type { NetscanTargets, ScanConsent } from '@cmx/contracts';
import { ActionMenu, Ban, ConfirmDialog, FileText, IconButton, Mail, MessageSquare, notify, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { saveBlob } from '../files/FileContent';

/** Gemeinsame Bausteine von NetScan und WebScan (28.12.2026, Regeln 123 und 150): Senden an den Kontakt und Einverständnis */
const NO_TARGETS: NetscanTargets = { emails: [], mobiles: [], invoice: false };
const menuButton = 'inline-flex size-9 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--default)] pointer-coarse:size-11';

/** E-Mail-Adressen und Handynummern des Kontakts und seiner Ansprechpartner */
export function useScanTargets(contactId: string | null | undefined): NetscanTargets {
  const { api } = useApp();
  const [targets, setTargets] = useState(NO_TARGETS);
  useEffect(() => {
    setTargets(NO_TARGETS);
    if (!contactId) return;
    let alive = true;
    api.netscans.targets(contactId).then((t) => alive && setTargets(t), () => undefined);
    return () => {
      alive = false;
    };
  }, [api, contactId]);
  return targets;
}

/** Symbole E-Mail und SMS: Klick zeigt die Adressen des Kontakts, danach folgt eine kurze Rückfrage. `what` z. B. „Link“, „Bericht“ */
export function SendIcons({ what, targets, hasContact, disabled, onSend, testId }: { what: string; targets: NetscanTargets; hasContact: boolean; disabled?: boolean; onSend: (via: 'email' | 'sms', to: string) => void; testId: string }) {
  const [ask, setAsk] = useState<{ via: 'email' | 'sms'; value: string; name: string } | null>(null);
  const icon = (via: 'email' | 'sms') => {
    const Icon = via === 'email' ? Mail : MessageSquare;
    const list = via === 'email' ? targets.emails : targets.mobiles;
    const label = `${what} per ${via === 'email' ? 'E-Mail' : 'SMS'} senden`;
    const missing = via === 'email' ? 'Beim Kontakt steht keine E-Mail-Adresse' : 'Beim Kontakt steht keine Handynummer';
    if (disabled || !list.length) return <IconButton icon={Icon} label={!disabled && hasContact ? missing : label} isDisabled className="pointer-coarse:size-11" data-testid={`${testId}-${via}`} />;
    return (
      <span title={label}>
        <ActionMenu label={label} trigger={<Icon size={18} aria-hidden />} triggerClassName={menuButton} testId={`${testId}-${via}`} actions={list.map((t) => ({ key: t.value, label: t.value, hint: t.name || undefined, onAction: () => setAsk({ via, ...t }) }))} />
      </span>
    );
  };
  return (
    <>
      {icon('email')}
      {icon('sms')}
      <ConfirmDialog
        open={!!ask}
        title={ask?.via === 'sms' ? 'SMS senden' : 'E-Mail senden'}
        message={ask ? `${what === 'Link' ? 'Den Link' : 'Den Bericht'} an ${ask.value}${ask.name ? ` (${ask.name})` : ''} senden?` : ''}
        confirmLabel="Senden"
        onClose={() => setAsk(null)}
        onConfirm={() => {
          const a = ask;
          setAsk(null);
          if (a) onSend(a.via, a.value);
        }}
      />
    </>
  );
}

/** Wer wann unterschrieben hat, Nachweis als PDF und Widerruf */
export function ConsentLine({ consent: c, onRevoked, readOnly }: { consent: ScanConsent; onRevoked?: () => void; readOnly?: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [ask, setAsk] = useState(false);
  if (!c.signedAt) return null;
  const run = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      notify.error(what, errorMessage(e));
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-1 text-sm" data-testid="scan-consent">
      <span className="min-w-0 break-words">
        Einverständnis von {c.signer}, {fmt.dateTime(c.signedAt)}, {c.scope === 'always' ? 'gilt auch für künftige Scans' : 'nur für diesen Scan'}
      </span>
      {c.file ? <IconButton icon={FileText} label="Einverständnis (PDF) herunterladen" size="sm" onPress={() => void run('Download fehlgeschlagen', async () => saveBlob(await api.files.content(c.file!.id), c.file!.name))} data-testid="scan-consent-pdf" /> : null}
      {onRevoked && c.id ? <IconButton icon={Ban} label="Einverständnis widerrufen" size="sm" isDisabled={readOnly} onPress={() => setAsk(true)} data-testid="scan-consent-revoke" /> : null}
      <ConfirmDialog
        open={ask}
        title="Einverständnis widerrufen"
        message={`Vor dem nächsten Scan muss der Kunde neu unterschreiben. Der Nachweis von ${c.signer} bleibt erhalten.`}
        confirmLabel="Widerrufen"
        onClose={() => setAsk(false)}
        onConfirm={() => {
          setAsk(false);
          void run('Nicht widerrufen', async () => (await api.scanConsents.revoke(c.id!), notify.success('Einverständnis widerrufen'), onRevoked!()));
        }}
      />
    </span>
  );
}
