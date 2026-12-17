import { formatSetNumber, inventoryCodeFromScan, inventoryQrUrl, qrMatrix } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('Inventar: QR-Etiketten und Scanner (17.12.2026)', () => {
  it('QR-Adresse führt auf die Scan-Seite und liest sich wieder zurück', () => {
    const url = inventoryQrUrl('https://one.example.ch/', 'INV-00012');
    expect(url).toBe('https://one.example.ch/#/inventory-scan?module=inventory&code=INV-00012');
    expect(inventoryCodeFromScan(url)).toBe('INV-00012');
    expect(qrMatrix(url).length).toBeGreaterThan(20);
  });
  it('erkennt Codes in verschiedenen Schreibweisen', () => {
    expect(inventoryCodeFromScan(' inv-12 ')).toBe('INV-00012');
    expect(inventoryCodeFromScan('DV 26 8')).toBe('DV-26-0008');
    expect(inventoryCodeFromScan('dv-26-0008')).toBe('DV-26-0008');
    expect(inventoryCodeFromScan('SN-T14-0001')).toBe('SN-T14-0001');
    expect(inventoryCodeFromScan('https://x/#/inventory-scan?code=DV-27-0012&module=inventory')).toBe('DV-27-0012');
    expect(formatSetNumber(8, 2026)).toBe('DV-26-0008');
    expect(formatSetNumber(12345, 2027)).toBe('DV-27-12345');
  });
});
