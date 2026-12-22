import type { Instance, Server, Snippet, SnippetInput, SnippetScope } from '@cmx/contracts';
import { Code, EditorHeader, ErrorState, ForbiddenState, FormGrid, LoadingState, notify, SectionCard, SelectField, TextArea, TextField, Users } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { ContactCard, UserField } from '../shared/fields';
import { useEditor } from '../shared/useEditor';

export const SNIPPET_SCOPES: { value: SnippetScope; label: string }[] = [
  { value: 'general', label: 'Allgemein' },
  { value: 'server', label: 'Server' },
  { value: 'instance', label: 'Instanz' },
];

/** Snippet auf eigener Seite (Regel 110) */
export function SnippetEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const mod = useRoute().params.get('module') ?? 'server';
  const [servers, setServers] = useState<Server[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  useEffect(() => {
    api.servers.list({ page: 1, pageSize: 500 }).then((r) => setServers(r.items), () => undefined);
    api.instances.list({ page: 1, pageSize: 500 }).then((r) => setInstances(r.items), () => undefined);
  }, [api]);
  const ed = useEditor<Snippet, SnippetInput>(api.snippets, id, () => ({ name: '', scope: 'general', targetId: null, content: '', contactId: null, responsibleUserId: session.user.id }));
  const back = () => navigate(href('snippets', mod));
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Snippet" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const ro = !can('snippets.write');
  const d = ed.draft;
  const set = ed.update;
  const targets = d.scope === 'server' ? servers : instances;
  return (
    <div className="pb-6" data-testid="snippet-editor">
      <EditorHeader
        title={d.name || (ed.isNew ? 'Neues Snippet' : 'Snippet')}
        subtitle="Snippets sind Vorlagen. Eine Ausführung erfolgt nie direkt aus dem Browser."
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('snippets/new', mod), { force: true })}
        addLabel="Snippet: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Snippet"
            readOnly={ro}
            canDelete={can('snippets.delete')}
            dirty={ed.dirty}
            onDuplicate={(rid) => api.snippets.duplicate(rid)}
            onArchive={(rid, a) => api.snippets.setArchived(rid, a)}
            onRemove={(rid, v) => api.snippets.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`snippets/${nid}`, mod))}
            onDone={back}
            testIdPrefix="snippet"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`snippets/${s.id}`, mod), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Snippet" icon={Code}>
            <FormGrid cols={2}>
              <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={ed.fieldErrors.name} disabled={ro} data-testid="snippet-name" />
              <SelectField label="Verfügbar für" required value={d.scope} onChange={(v) => v && set({ scope: v, targetId: null })} options={SNIPPET_SCOPES} isDisabled={ro} data-testid="snippet-scope" />
              {d.scope !== 'general' ? (
                <SelectField
                  searchable
                  label="Zuordnung"
                  value={d.targetId}
                  onChange={(v) => set({ targetId: v })}
                  options={targets.map((t) => ({ value: t.id, label: t.name }))}
                  error={ed.fieldErrors.targetId}
                  isDisabled={ro}
                  className="sm:col-span-2"
                  data-testid="snippet-target"
                />
              ) : null}
            </FormGrid>
            <TextArea label="Inhalt" required className="mt-3 font-mono" rows={10} value={d.content} onChange={(v) => set({ content: v })} error={ed.fieldErrors.content} disabled={ro} data-testid="snippet-content" />
          </SectionCard>
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <ContactCard value={d.contactId ?? null} onChange={(v) => set({ contactId: v })} disabled={ro} />
        </EditorAside>
      </div>
    </div>
  );
}
