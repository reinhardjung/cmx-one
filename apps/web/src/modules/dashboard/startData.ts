import { type Article, type Contact, type FileRecord, type Instance, type Project, type Server, type Ticket } from '@cmx/contracts';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { listAll } from '../projects/boards';
import { ALL, type Svc } from './DashboardParts';

/* ------------------------------------------------------------------------------- Daten */
export interface StartData {
  servers: Server[];
  instances: Instance[];
  projects: Project[];
  contacts: Contact[];
  receipts: number;
  articles: Article[];
  files: FileRecord[];
  tickets: Ticket[];
}
export function useStartData() {
  const { api, session } = useApp();
  const perms = new Set(session.user.permissions);
  const all = <T,>(p: string, svc: Svc<T>) => (perms.has(`${p}.read` as never) ? listAll(svc, {}) : Promise.resolve([] as T[]));
  return useLoad(async (): Promise<StartData> => {
    const [allServers, instances, projects, contacts, receipts, articles, files, tickets] = await Promise.all([
      all('servers', api.servers),
      all('instances', api.instances),
      all('projects', api.projects),
      all('contacts', api.contacts),
      perms.has('receipts.read' as never) ? api.receipts.list({ page: 1, pageSize: 1 }).then((r) => r.total) : Promise.resolve(0),
      all('articles', api.articles),
      perms.has('files.read' as never) ? api.files.list({ ...ALL, sort: { field: 'modifiedAt', direction: 'desc' } }).then((r) => r.items) : Promise.resolve([] as FileRecord[]),
      all('tickets', api.tickets),
    ]);
    // externe Server überwacht CMX nicht und zählt sie in den Kennzahlen nicht mit (Regel 123)
    const servers = allServers.filter((s) => !s.external);
    return { servers, instances, projects, contacts, receipts, articles, files, tickets };
  }, [api]);
}
