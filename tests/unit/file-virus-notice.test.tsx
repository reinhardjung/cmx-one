import * as fx from '@cmx/fixtures';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileProcessing } from '@cmx/contracts';
import { FileProcessingStatus } from '../../apps/web/src/modules/files/FileContent';

const m = vi.hoisted(() => ({ api: { files: { processing: vi.fn(), releaseVirus: vi.fn() } }, rights: new Set<string>() }));
vi.mock('../../apps/web/src/app/context', async (load) => ({ ...(await load<object>()), useApp: () => ({ api: m.api }), useCan: () => (r: string) => m.rights.has(r) }));
afterEach(cleanup);

const file = { ...fx.files[0]!, name: 'setup.exe', mimeType: 'application/octet-stream' };
const state = (virus?: FileProcessing['virus']) => ({ status: 'unsupported', virus }) as unknown as FileProcessing;

describe('Dateien: Hinweis zum Virenschutz (Regel 188)', () => {
  it('nichts bei sauberen Dateien, ein Satz solange die Prüfung aussteht', async () => {
    m.api.files.processing.mockResolvedValue(state({ state: 'pending', signature: '' }));
    render(h(FileProcessingStatus, { file }));
    expect((await screen.findByTestId('file-virus')).textContent).toContain('folgt in den nächsten Minuten');
    cleanup();
    m.api.files.processing.mockResolvedValue(state());
    const { container } = render(h(FileProcessingStatus, { file }));
    await waitFor(() => expect(container.textContent).toBe(''));
  });

  it('gesperrt: freigeben kann nur die Administration, nach Rückfrage', async () => {
    m.api.files.processing.mockResolvedValue(state({ state: 'infected', signature: 'Test-Virus' }));
    render(h(FileProcessingStatus, { file }));
    expect((await screen.findByRole('alert')).textContent).toContain('Virus (Test-Virus)');
    expect(screen.queryByTestId('file-virus-release')).toBeNull();
    cleanup();
    m.rights = new Set(['settings.manage', 'files.write']);
    m.api.files.releaseVirus.mockResolvedValue(state());
    render(h(FileProcessingStatus, { file }));
    fireEvent.click(await screen.findByTestId('file-virus-release'));
    expect(m.api.files.releaseVirus).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Freigeben' }));
    await waitFor(() => expect(screen.queryByTestId('file-virus')).toBeNull());
    expect(m.api.files.releaseVirus).toHaveBeenCalledWith(file.id);
  });
});
