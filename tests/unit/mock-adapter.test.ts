import { MockDb } from '../../apps/web/src/adapters/mock/db';
import { createMockApi } from '../../apps/web/src/adapters/mock/mock-api';
import { contractSuite } from '../contract/suite';

/** Vertragstests gegen den Mock-Adapter (isolierte Frontend Edition). */
contractSuite(async () => {
  sessionStorage.clear();
  const db = new MockDb();
  db.setControls({ latency: 0 });
  return {
    api: createMockApi(db),
    setRole: async (role) => db.setControls({ role }),
    signOut: async () => db.setControls({ signedIn: false }),
  };
});
