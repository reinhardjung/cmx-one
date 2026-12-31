import type { CmxApi } from '@cmx/contracts';

declare const __CMX_ADAPTER__: 'mock' | 'http';

/**
 * Adapterwahl zur Build-Zeit. Im Produktionsbuild ist __CMX_ADAPTER__ fest 'http';
 * der Mock-Zweig wird dadurch entfernt und nicht gebündelt (geprüft durch scripts/check-no-mock-in-prod.mjs).
 */
export async function loadApi(): Promise<CmxApi> {
  if (__CMX_ADAPTER__ === 'mock') {
    const m = await import('./mock/mock-api');
    return m.createMockApi();
  }
  const h = await import('./http/http-api');
  const { requestConfirmation } = await import('../app/step-up');
  return h.createHttpApi({ confirm: requestConfirmation });
}

export const ADAPTER_KIND: 'mock' | 'http' = __CMX_ADAPTER__;
