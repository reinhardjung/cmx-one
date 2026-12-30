import type { Article, RecordMeta, ResourceService } from '@cmx/contracts';
import { FileText, History, notify, SectionCard, useFormat, type ColumnDef } from '@cmx/core';
import type { ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { saveBlob } from '../files/FileContent';
import { ArticleVariantSelect } from '../shared/ArticleVariantSelect';
import { useArticles } from '../shared/fields';

/** Gemeinsame Bausteine der Scans (29.12.2026, Reiny, Regeln 150 und 169): Alle sind gleich aufgebaut, Liste mit „+“ und je Scan eine Seite. */
interface ScanRow extends RecordMeta {
  contactId: string | null;
  customer: string;
  /** fehlt beim MailScan: Dort wird nichts je Postfach verrechnet */
  articleId?: string | null;
  variantId?: string | null;
  article?: string;
}

/** Spalten „Kontakt“ und „Artikel“: Der Filter bietet nur an, was vorkommt. Klick öffnet Kontakt oder Artikel, der Rest der Zeile den Scan. */
export function useScanColumns<T extends ScanRow>(service: Pick<ResourceService<T, never>, 'list'>): ColumnDef<T>[] {
  const can = useCan();
  const all = useLoad(() => service.list({ page: 1, pageSize: 1000 }), [service]).value?.items ?? [];
  const options = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de', { numeric: true })).map((value) => ({ value, label: value }));
  return [
    { key: 'customer', label: 'Kontakt', width: 260, primary: true, filter: 'suggest', filterOptions: options(all.map((n) => n.customer)), href: (n) => (n.contactId && n.customer && can('contacts.read') ? href(`contacts/${n.contactId}`, 'start') : undefined), render: (n) => n.customer || '–' },
    { key: 'article', label: 'Artikel', width: 260, filter: 'suggest', filterOptions: options(all.map((n) => n.article ?? '')), href: (n) => (n.article && can('articles.read') ? href(`articles/${n.articleId}`, 'business', n.variantId ? { variant: n.variantId } : {}) : undefined), render: (n) => n.article || '–' },
  ];
}

/** „Wird verrechnet mit“ in der Kachel „Verrechnung“ */
export function ScanArticle({ articleId, variantId, onChange, error, disabled, testId }: { articleId: string | null; variantId: string | null; onChange: (articleId: string | null, variantId: string | null) => void; error?: string; disabled: boolean; testId: string }) {
  const articles = useArticles();
  return <ArticleVariantSelect label="Wird verrechnet mit" articles={articles.filter((a: Article) => a.active || a.id === articleId)} value={variantId} onChange={onChange} error={error} disabled={disabled} hideDiscontinued testId={testId} />;
}

export function ScanLog({ log, empty, testId, children }: { log: { id: string; at: string; text: string; link?: string }[] | undefined; empty: string; testId: string; children?: ReactNode }) {
  const fmt = useFormat();
  return (
    <SectionCard title="Verlauf" icon={History}>
      {log?.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm" data-testid={testId}>
          {log.map((e) => (
            <li key={e.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
              <span className="shrink-0 tabular-nums text-[var(--muted)] sm:w-36">{fmt.dateTime(e.at)}</span>
              <span className="min-w-0">
                <span className="break-words">{e.text}</span>
                {e.link ? <span className="block break-all text-xs text-[var(--muted)]">{e.link}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">{empty}</p>
      )}
      {children}
    </SectionCard>
  );
}

/** Inhalt der Kachel „Dateien“: Dateien des Scans und die Rechnung */
export function ScanFiles({ files, receipt, empty, testId }: { files: ({ id: string; name: string } | null | undefined)[]; receipt: { id: string; number: string } | null | undefined; empty: string; testId: string }) {
  const { api } = useApp();
  const list = files.filter((f) => !!f);
  const download = async (f: { id: string; name: string }) => {
    try {
      saveBlob(await api.files.content(f.id), f.name);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };
  if (!list.length && !receipt) return <p className="text-sm text-[var(--muted)]">{empty}</p>;
  return (
    <ul className="space-y-2 text-sm" data-testid={testId}>
      {list.map((f) => (
        <FileLink key={f.id} onOpen={() => void download(f)} text={f.name} />
      ))}
      {receipt ? <FileLink onOpen={() => navigate(href(`receipts/${receipt.id}`, 'business'))} text={`Rechnung ${receipt.number}`} /> : null}
    </ul>
  );
}

export const FileLink = ({ onOpen, text }: { onOpen: () => void; text: string }) => (
  <li>
    <button type="button" onClick={onOpen} className="inline-flex items-start gap-2 text-left text-[var(--accent)] hover:underline">
      <FileText size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span className="break-words">{text}</span>
    </button>
  </li>
);
