import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpApi } from '../../apps/web/src/adapters/http/http-api';
import { StepUpHost } from '../../apps/web/src/app/StepUpHost';
import { requestConfirmation, confirmInWindow } from '../../apps/web/src/app/step-up';

/** Regel 182, Oberfläche: Fenster „Mit Passkey bestätigen“, danach läuft dieselbe Anfrage weiter. */
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function server() {
  const s = { confirmed: false, calls: [] as { method: string; url: string; body: unknown }[] };
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    if (url.endsWith('/session/confirmation')) return json(200, { confirmed: s.confirmed });
    s.calls.push({ method, url, body: init.body });
    if (!s.confirmed) return json(403, { code: 'confirmation_required', message: 'Bitte zuerst mit deinem Passkey bestätigen.', fieldErrors: [] });
    return url.includes('export') || url.includes('/content') ? new Response('zip') : json(200, { ok: true, password: 'x' });
  }) as typeof globalThis.fetch;
  return { s, api: createHttpApi({ fetch, csrf: () => 't', confirm: requestConfirmation }) };
}
const popup = () => ({ closed: false, close: vi.fn(), location: { href: '' } }) as unknown as Window & { close: ReturnType<typeof vi.fn> };

let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  open = vi.spyOn(window, 'open');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Passkey nochmals verlangen', () => {
  it('zeigt das Fenster und schickt danach genau dieselbe Anfrage; Eingaben bleiben erhalten', async () => {
    const { s, api } = server();
    const w = popup();
    open.mockReturnValue(w);
    render(<StepUpHost />);
    const saved = api.sshKeys.save({ data: { title: 'Büro' } } as never);
    fireEvent.click(await screen.findByTestId('step-up-confirm'));
    expect(open).toHaveBeenCalledWith('/auth/step-up', 'cmx-passkey', expect.any(String));
    s.confirmed = true;
    await expect(saved).resolves.toMatchObject({ ok: true });
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]).toEqual(s.calls[0]);
    expect(w.close).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId('step-up')).toBeNull());
  });

  it('mehrere Anfragen teilen sich ein Fenster; Downloads laufen ebenfalls weiter', async () => {
    const { s, api } = server();
    open.mockReturnValue(popup());
    render(<StepUpHost />);
    const all = Promise.all([api.credentials.reveal('a', 'show'), api.systemData.exportZip(), api.vault.download('v')]);
    fireEvent.click(await screen.findByTestId('step-up-confirm'));
    expect(screen.getAllByTestId('step-up')).toHaveLength(1);
    s.confirmed = true;
    await all;
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('Abbrechen: verständliche Meldung, nichts wird wiederholt', async () => {
    const { s, api } = server();
    render(<StepUpHost />);
    const r = api.credentials.reveal('a', 'show').catch((e: Error) => e);
    fireEvent.click(await screen.findByTestId('step-up-cancel'));
    expect(await r).toMatchObject({ code: 'confirmation_required', message: 'Nicht mit Passkey bestätigt. Es wurde nichts ausgeführt.' });
    expect(s.calls).toHaveLength(1);
  });

  it('vom Browser blockiertes Fenster wird gemeldet', async () => {
    const { api } = server();
    open.mockReturnValue(null);
    render(<StepUpHost />);
    const r = api.credentials.reveal('a', 'show').catch((e: Error) => e);
    fireEvent.click(await screen.findByTestId('step-up-confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Browser hat das Fenster blockiert');
    fireEvent.click(screen.getByTestId('step-up-cancel'));
    await r;
  });

  it('grosser Import fragt vor dem Hochladen', async () => {
    const { s, api } = server();
    open.mockReturnValue(popup());
    render(<StepUpHost />);
    const r = api.systemData.importZip(new File(['x'], 'a.zip'), 'merge');
    fireEvent.click(await screen.findByTestId('step-up-confirm'));
    expect(s.calls).toHaveLength(0);
    s.confirmed = true;
    await r;
    expect(s.calls).toHaveLength(1);
  });

  it('schon geöffneter Tab (Terminal) übernimmt die Bestätigung selbst; geschlossen heisst abgebrochen', async () => {
    const { s, api } = server();
    render(<StepUpHost />);
    const tab = popup();
    let release = confirmInWindow(tab);
    const ok = api.credentials.reveal('a', 'show');
    await waitFor(() => expect(tab.location.href).toBe('/auth/step-up'));
    expect(screen.queryByTestId('step-up')).toBeNull();
    s.confirmed = true;
    await ok;
    release();
    s.confirmed = false;
    const second = popup();
    release = confirmInWindow(second);
    const r = api.credentials.reveal('a', 'show').catch((e: Error) => e);
    await waitFor(() => expect(second.location.href).toBe('/auth/step-up'));
    act(() => void Object.assign(second, { closed: true }));
    expect(await r).toMatchObject({ code: 'confirmation_required' });
    release();
  });
});
