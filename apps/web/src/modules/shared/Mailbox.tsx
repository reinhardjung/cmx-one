import { MAILBOX_PLACE } from '@cmx/contracts';
import { notify } from '@cmx/core';
import { Fragment } from 'react';
import { useApp, useCan } from '../../app/context';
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

/** Hinweis, solange kein Postfach eingetragen ist (Reiny 27.12.2026) */
export function MailSetupHint({ what }: { what: string }) {
  return (
    <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm mb-3" data-testid="send-not-configured">
      Damit CMX One {what} verschicken kann, braucht es einmalig dein Postfach. <MailSettingsLink>Trage es in den Einstellungen unter „Belege“ ein.</MailSettingsLink> Danach machst du hier weiter.
    </p>
  );
}

/**
 * Meldung des Servers, in der die Stelle für das Postfach (`MAILBOX_PLACE`) ein Link ist. `system`: Berichte und Alarme
 * laufen über das Postfach der Administration. Wer es nicht einrichten darf, liest, wer es tun kann.
 */
export function MailboxText({ children, system }: { children: string; system?: boolean }) {
  const { session } = useApp();
  const can = useCan();
  const parts = children.split(MAILBOX_PLACE);
  if (parts.length === 1) return <>{children}</>;
  if (!(can('receipts.write') && (!system || session.user.role === 'admin'))) return <>{children} Das kann nur die Administration einrichten.</>;
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i ? <MailSettingsLink>{MAILBOX_PLACE}</MailSettingsLink> : null}
          {p}
        </Fragment>
      ))}
    </>
  );
}

/** Fehlermeldung; fehlt das Postfach, steht der Link darin und sie bleibt stehen, bis man sie schliesst. */
export function notifyMailError(title: string, e: unknown, system = false) {
  const text = typeof e === 'string' ? e : errorMessage(e);
  if (!text.includes(MAILBOX_PLACE)) return void notify.error(title, text);
  // Mit dem Klick auf den Link schliesst sie sich, sonst läge sie über den Einstellungen
  const id: string = notify.error(
    title,
    <span onClick={(ev) => (ev.target as HTMLElement).closest('button') && notify.close(id)}>
      <MailboxText system={system}>{text}</MailboxText>
    </span>,
    { timeout: 0 },
  );
}
