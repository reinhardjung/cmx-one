import { MAILBOX_PLACE, SENDER_PLACE } from '@cmx/contracts';
import { notify } from '@cmx/core';
import { Fragment } from 'react';
import { useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/** Die Einstellungen legen sich über das offene Fenster und zeigen gleich das Postfach; Angefangenes bleibt stehen. */
let scrollToMailbox = false;
export const openMailSettings = () => {
  scrollToMailbox = true;
  window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: 'receipts' }));
};
/** Einmal je Klick auf den Link: soll der Bereich „Persönlicher E-Mail-Versand“ in Sicht rücken? */
export const takeMailboxScroll = () => {
  const v = scrollToMailbox;
  scrollToMailbox = false;
  return v;
};

export function MailSettingsLink({ children }: { children: string }) {
  return (
    <button type="button" className="text-[var(--accent)] underline cursor-pointer text-left" onClick={openMailSettings} data-testid="open-mail-settings">
      {children}
    </button>
  );
}

/** Einstellungen → E-Mail-Absender: Konten für Berichte, Alarme, Shop und Newsletter (Regel 146) */
const openSenders = () => void window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: 'senders' }));
export function SendersLink({ children }: { children: string }) {
  return (
    <button type="button" className="text-[var(--accent)] underline cursor-pointer text-left" onClick={openSenders} data-testid="open-senders">
      {children}
    </button>
  );
}

/** Hinweis, solange kein Postfach eingetragen ist (Reiny 27.12.2026) */
export function MailSetupHint({ what }: { what: string }) {
  return (
    <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm mb-3" data-testid="send-not-configured">
      Damit CMX One {what} verschicken kann, braucht es einmalig dein Postfach. <MailSettingsLink>Trage es in den Einstellungen unter „Belege“ ein.</MailSettingsLink> Danach machst du hier weiter.
    </p>
  );
}

/** Dasselbe für das, was CMX One selbst verschickt: dafür gibt es eigene Konten */
export function SenderSetupHint({ what }: { what: string }) {
  return (
    <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm mb-3" data-testid="sender-not-configured">
      Damit CMX One {what} verschicken kann, braucht es einmalig ein Postfach. <SendersLink>Trage es in den Einstellungen unter „E-Mail-Absender“ ein.</SendersLink> Danach machst du hier weiter.
    </p>
  );
}

const PLACES = new RegExp(`(${MAILBOX_PLACE}|${SENDER_PLACE})`);
/** Nennt der Text eine Stelle, an der man ein Postfach einträgt? */
export const hasMailboxPlace = (text: string) => PLACES.test(text);

/** Meldung des Servers, in der die Stelle für das Postfach ein Link ist. Wer es nicht einrichten darf, liest, wer es tun kann. */
export function MailboxText({ children }: { children: string }) {
  const can = useCan();
  if (!hasMailboxPlace(children)) return <>{children}</>;
  if (!can(children.includes(SENDER_PLACE) ? 'settings.manage' : 'receipts.write')) return <>{children} Das kann nur die Administration einrichten.</>;
  return (
    <>
      {children.split(PLACES).map((p, i) => (
        <Fragment key={i}>{p === MAILBOX_PLACE ? <MailSettingsLink>{p}</MailSettingsLink> : p === SENDER_PLACE ? <SendersLink>{p}</SendersLink> : p}</Fragment>
      ))}
    </>
  );
}

/** Fehlermeldung; fehlt das Postfach, steht der Link darin und sie bleibt stehen, bis man sie schliesst. */
export function notifyMailError(title: string, e: unknown) {
  const text = typeof e === 'string' ? e : errorMessage(e);
  if (!hasMailboxPlace(text)) return void notify.error(title, text);
  // Mit dem Klick auf den Link schliesst sie sich, sonst läge sie über den Einstellungen
  const id: string = notify.error(
    title,
    <span onClick={(ev) => (ev.target as HTMLElement).closest('button') && notify.close(id)}>
      <MailboxText>{text}</MailboxText>
    </span>,
    { timeout: 0 },
  );
}
