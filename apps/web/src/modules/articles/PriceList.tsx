/** Preisliste aus der Artikelliste (29.12.2026, Reiny, Regel 168): CSV für Partner, PDF für Kunden */
import { priceList, priceListCsv, priceListFileName, renderPriceListPdf, type Article, type ReceiptPdfLogo } from '@cmx/contracts';
import { Button, Dialog, IconButton, notify, NumberField, RadioGroup, Tag, todayIso, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { downloadText, errorMessage } from '../../app/hooks';
import { letterheadContact, openPdf, prepareLogo } from '../receipts/receiptPdf';
import { listScope } from '../shared/backup';
import { useContactOptions } from '../shared/fields';
import type { ListScopeContext } from '../shared/ResourceListPage';

type Format = 'csv' | 'pdf';

/** Symbol über der Artikelliste; der Umfang ist derselbe wie beim Export (Regel 161), „alle“ ohne Archiv */
export function PriceListButton({ exportScope, exportWhat }: ListScopeContext) {
  const { api } = useApp();
  const can = useCan();
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      setArticles(await listScope(api.articles, await exportScope(), {}));
    } catch (e) {
      notify.error('Preisliste nicht erstellt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <IconButton icon={Tag} label={`Preisliste: ${exportWhat}`} variant="outline" isDisabled={busy || !can('articles.export')} onPress={() => void open()} data-testid="tb-price-list" />
      {articles ? <PriceListDialog articles={articles} what={exportWhat} onClose={() => setArticles(null)} /> : null}
    </>
  );
}

function PriceListDialog({ articles, what, onClose }: { articles: Article[]; what: string; onClose: () => void }) {
  const { api, settings } = useApp();
  const lookupLabel = useLookupLabel();
  const fmt = useFormat();
  const [format, setFormat] = useState<Format>('csv');
  const [discount, setDiscount] = useState<number | null>(null);
  const issuer = letterheadContact({ area: 'sales', contactId: null }, useContactOptions((c) => c.isOwnCompany).map((c) => c.contact));
  // Logo vorab laden, damit das PDF direkt beim Klick aufgeht (sonst sperrt der Browser das Fenster)
  const logoId = issuer?.photoFileId ?? issuer?.logoFileId ?? null;
  const [logo, setLogo] = useState<{ id: string; img: ReceiptPdfLogo | null } | null>(null);
  useEffect(() => {
    if (!logoId) return;
    let alive = true;
    const done = (img: ReceiptPdfLogo | null) => alive && setLogo({ id: logoId, img });
    api.files.content(logoId).then(prepareLogo).then(done, () => done(null));
    return () => {
      alive = false;
    };
  }, [api, logoId]);

  const valid = discount == null || (discount >= 0 && discount < 100);
  const list = priceList(articles, { lookupLabel, discount: valid ? discount : null });
  const left = [list.withoutPrice ? `${list.withoutPrice} ohne Verkaufspreis` : '', list.discontinued ? `${list.discontinued} ausgelaufen` : ''].filter(Boolean).join(', ');
  const create = () => {
    const name = priceListFileName(todayIso(), format);
    if (format === 'csv') downloadText(name, priceListCsv(list).replace(/^\uFEFF/, ''));
    else {
      if (!issuer) notify.error('Aussteller fehlt', 'Keine Organisation als „Unsere Firma / Belegaussteller“ markiert. Bitte im Kontakteditor festlegen.');
      openPdf(renderPriceListPdf(list, { issuer, logo: logo?.img ?? null, lookupLabel, date: fmt.date(todayIso()), print: settings.receiptPrint }), name);
    }
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Preisliste"
      testId="price-list"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" isDisabled={!valid || !list.prices || (format === 'pdf' && !!logoId && logo?.id !== logoId)} onPress={create} data-testid="price-list-create">
            Erstellen
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <RadioGroup
          label="Format"
          value={format}
          onChange={setFormat}
          options={[
            { value: 'csv', label: 'CSV für Partner' },
            { value: 'pdf', label: 'PDF für Kunden' },
          ]}
        />
        <NumberField label="Rabatt in Prozent" value={discount} onChange={setDiscount} error={valid ? undefined : 'Zwischen 0 und 99.'} placeholder="leer = normale Preise" data-testid="price-list-discount" />
        <p className="text-sm text-[var(--muted)]" data-testid="price-list-info">
          {list.prices ? `${list.prices} ${list.prices === 1 ? 'Preis' : 'Preise'} aus ${list.articles.length} Artikeln (${what}), ohne MWST.` : 'Keiner dieser Artikel hat einen Verkaufspreis.'}
          {left ? ` Weggelassen: ${left}.` : ''}
        </p>
      </div>
    </Dialog>
  );
}
