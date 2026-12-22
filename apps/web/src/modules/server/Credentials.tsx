import type { Credential, Instance, Server } from '@cmx/contracts';
import { Copy, notify, type ColumnDef } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useUserName } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { ResourceListPage } from '../shared/ResourceListPage';

/**
 * Zugangsdaten zu Servern und Instanzen (Entscheidungen O10/O14, 27.11.2026).
 * Sichtbar für Besitzer, Admins und gezielt freigegebene Benutzer; ändern nur der Besitzer.
 * Das Passwort kommt nur auf ausdrücklichen Abruf (Anzeigen/Kopieren) und jeder Abruf wird protokolliert.
 * Anlegen und Bearbeiten auf eigener Seite (Regel 107): `CredentialEditor`.
 */
export function CredentialsPage() {
  const { api } = useApp();
  const userName = useUserName();
  const route = useRoute();
  const mod = route.params.get('module') ?? 'server';
  const [servers, setServers] = useState<Server[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  useEffect(() => {
    Promise.all([api.servers.list({ page: 1, pageSize: 500 }), api.instances.list({ page: 1, pageSize: 500 })]).then(
      ([s, i]) => (setServers(s.items), setInstances(i.items)),
      () => undefined,
    );
  }, [api]);
  // frühere Links (Suche, Benachrichtigung): #/credentials?id=… → Editor-Seite
  const deepId = route.params.get('id');
  useEffect(() => {
    if (deepId) navigate(href(`credentials/${deepId}`, mod), { replace: true });
  }, [deepId, mod]);
  const target = (c: Credential) => servers.find((s) => s.id === c.serverId)?.name ?? instances.find((i) => i.id === c.instanceId)?.name ?? '';
  const copy = async (c: Credential) => {
    try {
      const { password } = await api.credentials.reveal(c.id, 'copy');
      await navigator.clipboard?.writeText(password);
      notify.success('Passwort kopiert', 'Der Abruf wurde protokolliert.');
    } catch (e) {
      notify.error('Kopieren fehlgeschlagen', errorMessage(e));
    }
  };
  const columns: ColumnDef<Credential>[] = [
    { key: 'title', label: 'Bezeichnung', width: 220, primary: true, render: (c) => c.title },
    { key: 'target', label: 'Server / Instanz', width: 200, render: target },
    { key: 'username', label: 'Benutzername', width: 170, filter: 'none', sortable: false, render: (c) => c.username },
    { key: 'address', label: 'Adresse', width: 230, filter: 'none', sortable: false, render: (c) => c.address },
    { key: 'owner', label: 'Besitzer', width: 160, render: (c) => userName(c.ownerUserId) + (c.sharedWithUserIds.length ? ` · ${c.sharedWithUserIds.length} Freigabe(n)` : '') },
  ];
  return (
    <ResourceListPage<Credential>
      listKey="credentials"
      pageKey="credentials"
      perm="credentials"
      entity="credential"
      service={api.credentials}
      columns={columns}
      rowLabel={(c) => c.title}
      onOpen={(c) => navigate(href(`credentials/${c.id}`, mod))}
      onNew={() => navigate(href('credentials/new', mod))}
      extraRowActions={(c) => (c.hasPassword ? [{ key: 'copy-password', label: 'Passwort kopieren', icon: Copy, onAction: () => void copy(c) }] : [])}
    />
  );
}
