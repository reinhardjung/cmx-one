/**
 * Fenster „Visitenkarte“ aus der Symbolleiste des eigenen Kontakts (27.12.2026, Reiny, Regel 116): Karte, QR-Code, Link
 * und – nur hier, nie auf der öffentlichen Seite – der Versand per E-Mail über das eigene Postfach.
 */
import { cardMailIssues, contactChannels } from '@cmx/contracts';
import { Button, Dialog, notify, SearchSelect, SwitchField } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useMailSettings } from '../receipts/Delivery';
import { MailSetupHint } from '../shared/Mailbox';
import { activeContactOption, useContactOptions } from '../shared/fields';
import { CardPreview, CardQr, type LoadedCard } from './BusinessCardCard';

export function BusinessCardDialog({ contactId, value, onClose }: { contactId: string; value: LoadedCard; onClose: () => void }) {
  const { card, url, center, busy, save } = value;
  return (
    <Dialog open onClose={onClose} title="Visitenkarte" size="half" testId="business-card-dialog">
      <div className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <CardPreview value={value} />
        <div className="min-w-0 space-y-5">
          {card.enabled ? (
            <>
              <div className="space-y-3 text-center">
                <CardQr url={url} center={center} />
                <a href={url} target="_blank" rel="noopener" className="inline-block text-sm font-medium text-[var(--accent)] underline [overflow-wrap:anywhere]" data-testid="card-link">
                  {url}
                </a>
              </div>
              <SendCard contactId={contactId} />
            </>
          ) : (
            <>
              <SwitchField label="Öffentlich, ohne Anmeldung" checked={false} onChange={(enabled) => void save({ enabled })} isDisabled={busy} />
              <p className="text-sm text-[var(--muted)]" data-testid="card-off">
                Link, QR-Code und Versand gibt es, sobald die Karte öffentlich ist. Was darauf steht, wählst du am Kontakt in der Kachel „Visitenkarte“ unter „Sichtbar“.
              </p>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** Ein Feld: E-Mail-Adresse eintippen oder Kontakt wählen, dann steht dessen Adresse im Feld */
function SendCard({ contactId }: { contactId: string }) {
  const { api } = useApp();
  const mail = useMailSettings();
  const contacts = useContactOptions((c) => c.id !== contactId && activeContactOption(c, null));
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (mail && !mail.configured) return <MailSetupHint what="Visitenkarten" />;

  const found = contacts.flatMap(({ value, label, contact }) =>
    [...new Set(contactChannels(contact).filter((c) => c.type === 'email' && c.value.trim()).map((c) => c.value.trim()))].map((email) => ({ value: `${value} ${email}`, label, description: email })),
  );
  const set = (v: string) => {
    setTo(v.trim());
    setError(null);
  };
  const send = async () => {
    const issue = cardMailIssues(to)[0];
    if (issue) return setError(issue.message);
    setBusy(true);
    try {
      await api.businessCard.send(contactId, to);
      notify.success('Visitenkarte gesendet', `An ${to}`);
      setTo('');
    } catch (e) {
      notify.error('Visitenkarte nicht gesendet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    // Knopf neben dem Feld: die offene Liste würde ihn darunter verdecken
    <div className="flex items-start gap-2">
      <SearchSelect
        className="flex-1"
        label="Per E-Mail senden"
        placeholder="E-Mail-Adresse oder Kontakt"
        value={to ? 'to' : null}
        onChange={(v) => v !== 'to' && set(v ? v.slice(v.indexOf(' ') + 1) : '')}
        onFreeText={set}
        options={[...(to ? [{ value: 'to', label: to, loose: true }] : []), ...found]}
        isDisabled={busy}
        error={error}
        data-testid="card-mail-to"
      />
      <Button variant="primary" className="mt-6 shrink-0" onPress={() => void send()} isPending={busy} data-testid="card-mail-send">
        Senden
      </Button>
    </div>
  );
}
