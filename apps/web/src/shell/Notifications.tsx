import { MAILBOX_PLACE, type Notification } from '@cmx/contracts';
import { Bell, Button, IconButton, useFormat } from '@cmx/core';
import { Popover } from '@heroui/react';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';
import { navigate } from '../app/router';
import { MailboxText } from '../modules/shared/Mailbox';

const mailbox = (body: string) => body.includes(MAILBOX_PLACE);

export function Notifications() {
  const { api } = useApp();
  const fmt = useFormat();
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const load = () => api.notifications.list().then(setItems, () => setItems([]));
  useEffect(() => {
    void load();
    // 8.3 Mitteilungen: neue Einträge (z. B. Ticket-E-Mails, Versandfehler) ohne Neuladen der Seite
    const t = setInterval(() => !document.hidden && void load(), 60_000);
    const onVisible = () => !document.hidden && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const unread = items.filter((n) => !n.read).length;
  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Popover.Trigger>
        <IconButton icon={Bell} label={unread ? `Benachrichtigungen (${unread} ungelesen)` : 'Benachrichtigungen'} badge={unread} onPress={() => (setOpen(true), void load())} data-testid="open-notifications" />
      </Popover.Trigger>
      <Popover.Content placement="bottom end" className="w-[min(360px,92vw)]">
        <Popover.Dialog aria-label="Benachrichtigungen" className="p-0">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
            <span className="font-semibold">Benachrichtigungen</span>
            <Button size="sm" variant="ghost" isDisabled={!unread} onPress={() => void api.notifications.markRead('all').then(load)}>
              Alle gelesen
            </Button>
          </div>
          <ul className="max-h-96 overflow-auto" data-testid="notification-list">
            {items.length === 0 ? <li className="p-4 text-sm text-[var(--muted)]">Keine Benachrichtigungen.</li> : null}
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className="w-full text-left px-4 py-3 hover:bg-[var(--default)] flex gap-3"
                  onClick={() => {
                    void api.notifications.markRead(n.id).then(load);
                    if (n.href) navigate(n.href);
                    setOpen(false);
                  }}
                >
                  <span className={`mt-1.5 size-2 rounded-full shrink-0 ${n.read ? 'bg-transparent' : 'bg-[var(--accent)]'}`} aria-label={n.read ? undefined : 'ungelesen'} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{n.title}</span>
                    {mailbox(n.body) ? null : <span className="block text-xs text-[var(--muted)]">{n.body}</span>}
                    <span className="block text-[11px] text-[var(--muted)] mt-1">{fmt.dateTime(n.at)}</span>
                  </span>
                </button>
                {/* Fehlt das Postfach, steht der Link dorthin im Text – darum ausserhalb des Knopfs */}
                {mailbox(n.body) ? (
                  <p className="pl-9 pr-4 pb-3 text-xs text-[var(--muted)]" onClick={(e) => (e.target as HTMLElement).closest('button') && setOpen(false)}>
                    <MailboxText>{n.body}</MailboxText>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
