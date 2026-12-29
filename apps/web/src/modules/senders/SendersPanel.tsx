import { ApiError, isSesHost, type SenderChoice, type SenderOverview } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, FormGrid, Mail, notify, Plus, SelectField, StatusChip } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { settingsInstalled } from '../../app/nav';
import { href, navigate, useRoute } from '../../app/router';
import { originParam } from '../shared/backTo';
import { MailSettingsLink } from '../shared/Mailbox';

const NONE = 'none';
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/** Einstellungen → E-Mail-Absender (Regel 146): Konten, von denen CMX One verschickt, und welches wofür gilt. Nur Administration. */
export function SendersPanel({ onLeave }: { onLeave: () => void }) {
  const { api, settings } = useApp();
  const shop = settingsInstalled('shop', settings.packages);
  const mod = useRoute().params.get('module') ?? 'start';
  const [o, setO] = useState<SenderOverview | null>(null);
  const [draft, setDraft] = useState<SenderChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, draft);
  const take = (v: SenderOverview) => (setO(v), setDraft(v.choice));
  useEffect(() => void api.senders.overview().then(take, (e) => notify.error('E-Mail-Absender nicht geladen', errorMessage(e))), [api]);
  if (!o || !draft) return null;
  const open = (id: string) => (onLeave(), navigate(href(`senders/${id}`, mod, originParam())));
  const dirty = JSON.stringify(draft) !== JSON.stringify(o.choice);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      take(await api.senders.choose({ ...draft, expectedVersion: o.version }));
      notify.success('E-Mail-Absender gespeichert');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const address = (id: string | null) => o.accounts.find((a) => a.id === id)?.fromAddress ?? null;
  const standard = draft.standard ? address(draft.standard) : (o.personal?.address ?? null);
  const none = o.accounts.length === 0;
  const purpose = (key: keyof SenderChoice, label: string, empty: string, hint: string, accounts = o.accounts) => (
    <div>
      <SelectField
        label={label}
        value={draft[key] ?? NONE}
        onChange={(v) => v && setDraft({ ...draft, [key]: v === NONE ? null : v })}
        options={[{ value: NONE, label: empty }, ...accounts.map((a) => ({ value: a.id, label: a.label }))]}
        allowEmpty={false}
        error={fieldError(err, key)}
        data-testid={`sender-${key}`}
      />
      <p className="mt-1 text-xs text-[var(--muted)]" data-testid={`sender-${key}-hint`}>
        {hint}
      </p>
    </div>
  );
  const from = (key: 'reports' | 'alarms', what: string) => {
    const a = address(draft[key]) ?? standard;
    return a ? `${what} gehen von ${a} aus.` : `${what} gehen noch nicht raus: Es fehlt ein Konto.`;
  };
  const shopFrom = draft.shop ? address(draft.shop) : draft.standard === o.choice.standard && !o.choice.shop ? o.from.shop : null;
  const ses = o.accounts.filter((a) => isSesHost(a.smtpHost));
  const news = o.newsletter;
  const newsHint = draft.newsletter
    ? `Der Newsletter geht von ${address(draft.newsletter)} über Amazon SES.`
    : news.existing
      ? `Der Newsletter geht über das Amazon SES, das schon auf dem Server eingerichtet ist${news.state === 'on' && !o.choice.newsletter ? ` (${news.from})` : ''}.`
      : news.state === 'unknown'
        ? 'Der Newsletter-Dienst antwortet gerade nicht. Versuche es später nochmals.'
        : `Der Newsletter ist ausgeschaltet. Er braucht ein eigenes Konto bei Amazon SES${ses.length ? '' : '. Lege es oben mit „Konto“ an'}. Über deinen eigenen Mailserver geht er nie: Viele Mails auf einmal könnten ihn auf Sperrlisten bringen, dann kämen auch deine normalen Mails nicht mehr an.`;
  return (
    <div className="space-y-6" data-testid="senders">
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold flex items-center gap-2">
            <Mail size={18} className="text-[var(--accent)]" aria-hidden /> E-Mail-Absender
          </h3>
          <span className="flex-1" />
          <Button size="sm" variant="primary" onPress={() => open('new')} data-testid="sender-add">
            <Plus size={16} aria-hidden /> Konto
          </Button>
        </div>
        <p className="text-sm text-[var(--muted)]">Von diesen Konten verschickt CMX One {shop ? 'Berichte, Alarme und die Mails des Online-Shops' : 'Berichte und Alarme'}. Ein einziges Konto genügt, nur der Newsletter braucht ein eigenes. Deine Belege und Einladungen gehen weiterhin von deinem persönlichen Postfach aus.</p>
        {none && !o.personal ? (
          <p className="rounded-lg bg-[var(--surface-secondary)] p-3 text-sm" data-testid="senders-empty">
            Noch ist kein Konto eingetragen, darum gehen keine Berichte und Alarme per E-Mail raus. Lege mit „Konto“ das erste an.
          </p>
        ) : (
          <ul className="space-y-2">
            {o.personal ? (
              <li className="rounded-xl border border-[var(--border)] p-3" data-testid="sender-personal">
                <div className="font-medium flex items-center gap-2">
                  <span className="truncate">Persönliches Postfach von {o.personal.name}</span>
                  {o.choice.standard ? null : <StatusChip tone="success">Standard</StatusChip>}
                </div>
                <div className="text-sm text-[var(--muted)] break-all">
                  {o.personal.address} · <MailSettingsLink>Einstellungen → Belege</MailSettingsLink>
                </div>
              </li>
            ) : null}
            {o.accounts.map((a) => (
              <li key={a.id} className="rounded-xl border border-[var(--border)] p-3" data-testid="sender-item">
                <div className="font-medium flex items-center gap-2">
                  <button type="button" data-entry="" className="truncate text-left hover:underline" onClick={() => open(a.id)}>
                    {a.label}
                  </button>
                  {o.choice.standard === a.id ? <StatusChip tone="success">Standard</StatusChip> : null}
                  {isSesHost(a.smtpHost) ? <StatusChip tone="neutral">Amazon SES</StatusChip> : null}
                </div>
                <div className="text-sm text-[var(--muted)] break-all">
                  {a.fromAddress} · {a.smtpHost}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {none ? null : (
        <section className="space-y-3 border-t border-[var(--border)] pt-4" data-testid="sender-choice">
          <h3 className="font-semibold">Welches Konto wofür?</h3>
          <FormGrid cols={2}>
            {purpose('standard', 'Standard', o.personal ? `Persönliches Postfach von ${o.personal.name}` : 'Kein Konto', 'Gilt überall, wo du nichts anderes wählst.')}
            {purpose('reports', 'Berichte', 'Standard', from('reports', 'Kundenberichte und Website-Berichte'))}
            {purpose('alarms', 'Systemmeldungen und Alarme', 'Standard', from('alarms', 'Alarme'))}
            {shop && purpose(
              'shop',
              'Online-Shop',
              'Postfach des Shop-Absenders, sonst Standard',
              shopFrom ? `Rechnungen und Bestätigungen des Shops gehen von ${shopFrom} aus.` : 'Rechnungen gehen von der Person aus, die unter „Online-Shop“ als Absender gewählt ist.',
            )}
            {news.state === 'none' ? null : purpose('newsletter', 'Newsletter', news.existing ? 'Amazon SES vom Server' : 'Kein Konto, Versand aus', newsHint, ses)}
          </FormGrid>
          <div className="flex justify-end">
            <Button variant="primary" onPress={() => void save()} isDisabled={!dirty} isPending={busy} data-testid="sender-choice-save">
              Speichern
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
