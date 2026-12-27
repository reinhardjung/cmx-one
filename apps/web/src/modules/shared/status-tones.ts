import type { ContactStatus, PaymentStatus } from '@cmx/contracts';
import type { Tone } from '@cmx/core';

/** Farben fester Statuswerte, die in Listen, Kacheln und Auswahlfeldern gleich sein müssen (Regel 142) */
export const PAYMENT_TONE: Record<PaymentStatus, Tone> = { not_recorded: 'neutral', open: 'warning', partial: 'warning', paid: 'success', overdue: 'danger' };
export const CONTACT_TONE: Record<ContactStatus, Tone> = { active: 'success', inactive: 'neutral', pause: 'warning', stop: 'danger', blocked: 'danger' };
