import { SHOP_DELIVERY_TEXT, type ShopDelivery, type ShopReceiptOrder } from '@cmx/contracts';
import { Button, notify, SectionCard, ShoppingCart, StatusChip, useFormat, type Tone } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href } from '../../app/router';

const TONE: Record<ShopDelivery, Tone> = { waiting: 'neutral', ready: 'warning', appointment: 'accent', delivered: 'success' };

/** Karte „Online-Shop“ am Beleg (Regel 191): was bestellt wurde und ob geliefert ist. Speichert sofort. */
export function ShopOrderCard({ receiptId, disabled }: { receiptId: string; disabled: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [o, setO] = useState<ShopReceiptOrder | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.shop.order(receiptId).then(setO, () => setO(null));
  }, [api, receiptId]);
  if (!o) return null;
  const deliver = async (delivered: boolean) => {
    setBusy(true);
    try {
      setO(await api.shop.setDelivered(receiptId, delivered));
      notify.success(delivered ? 'Als geliefert markiert' : 'Lieferung zurückgenommen');
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard title="Online-Shop" icon={ShoppingCart} actions={<StatusChip tone={TONE[o.delivery]}>{SHOP_DELIVERY_TEXT[o.delivery]}</StatusChip>}>
      <div data-testid="shop-order-card">
        <ul>
          {o.items.map((i, n) => (
            <li key={n} className={`py-1.5 text-sm ${n < o.items.length - 1 ? 'border-b border-[var(--separator)]' : ''}`}>
              <span className="font-semibold">{i.quantity} × </span>
              {i.agreement ? (
                <a className="hover:underline" href={href(`agreements/${i.agreement.id}`, 'business')} title={`Vertrag ${i.agreement.number} öffnen`}>
                  {i.title}
                </a>
              ) : (
                i.title
              )}
              {i.agreement || i.booking ? (
                <span className="block text-xs text-[var(--muted)]">
                  {[i.agreement ? `Abo, Vertrag ${i.agreement.number}` : '', i.booking ? (i.booking.quantity === 1 ? (i.booking.booked ? 'Termin gewählt' : 'Termin noch nicht gewählt') : `${i.booking.booked} von ${i.booking.quantity} Terminen gewählt`) : ''].filter(Boolean).join(' · ')}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        {o.error ? <p className="mt-2 text-xs text-[var(--danger)]">{o.error}</p> : null}
        {o.delivery === 'delivered' && o.deliveredAt ? (
          <p className="mt-2 text-xs text-[var(--muted)]">
            Geliefert am {fmt.dateTime(o.deliveredAt)}
            {o.deliveredBy ? `, ${o.deliveredBy}` : ''}
          </p>
        ) : null}
        {!disabled && (o.delivery === 'ready' || o.delivery === 'delivered') ? (
          <Button size="sm" variant="outline" className="mt-3" isDisabled={busy} onPress={() => void deliver(o.delivery === 'ready')} data-testid="shop-deliver">
            {o.delivery === 'ready' ? 'Als geliefert markieren' : 'Doch nicht geliefert'}
          </Button>
        ) : null}
      </div>
    </SectionCard>
  );
}
