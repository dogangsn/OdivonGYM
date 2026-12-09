import { AccountingEntry } from '../../core/models/accounting-entry.model';
import {
  EMPTY_LEDGER_FILTER,
  activeLedgerFilterCount,
  fromDateTimeInput,
  ledgerFetchRange,
  ledgerMethod,
  ledgerMoment,
  ledgerSource,
  matchesLedgerFilter,
  presetRange,
} from './ledger-filter';

function entry(p: Partial<AccountingEntry> & Record<string, unknown>): AccountingEntry {
  return {
    id: 'x',
    tenantId: 't',
    type: 'income',
    amount: 100,
    category: 'Market & Ürün Satışı',
    description: 'Protein tozu',
    entryDate: new Date(2026, 11, 9, 14, 35).toISOString(),
    createdAt: new Date(2026, 11, 9, 14, 35).toISOString(),
    ...p,
  } as unknown as AccountingEntry;
}

describe('ledger-filter', () => {
  it('normalizes payment methods like daily close', () => {
    expect(ledgerMethod('cash')).toBe('cash');
    expect(ledgerMethod('posCard')).toBe('card');
    expect(ledgerMethod('Havale')).toBe('transfer');
    expect(ledgerMethod('wallet')).toBe('wallet');
    expect(ledgerMethod('promotion')).toBe('promotion');
    expect(ledgerMethod(undefined)).toBe('none');
    expect(ledgerMethod('çek')).toBe('other');
  });

  it('maps reference types to sources', () => {
    expect(ledgerSource({ referenceType: undefined })).toBe('manual');
    expect(ledgerSource({ referenceType: 'package' as never })).toBe('membership');
    expect(ledgerSource({ referenceType: 'product-sale' })).toBe('product');
    expect(ledgerSource({ referenceType: 'exit-payment-sale' as never })).toBe('tab');
    expect(ledgerSource({ referenceType: 'receivable' as never })).toBe('receivable');
  });

  it('uses createdAt time for old midnight manual entries on the same day', () => {
    const e = { entryDate: new Date(2026, 11, 9).toISOString(), createdAt: new Date(2026, 11, 9, 10, 5).toISOString() };
    expect(ledgerMoment(e)!.getHours()).toBe(10);
    const other = { entryDate: new Date(2026, 11, 8).toISOString(), createdAt: new Date(2026, 11, 9, 10, 5).toISOString() };
    expect(ledgerMoment(other)!.getDate()).toBe(8);
    expect(ledgerMoment(other)!.getHours()).toBe(0);
  });

  it('filters by date range, method, category, amount and text', () => {
    const e = entry({ paymentMethod: 'card', recipientName: 'Ahmet Yılmaz' });
    const f = { ...EMPTY_LEDGER_FILTER };
    expect(matchesLedgerFilter(e, { ...f, from: '2026-12-09', to: '2026-12-09' })).toBeTrue();
    expect(matchesLedgerFilter(e, { ...f, from: '2026-12-10' })).toBeFalse();
    expect(matchesLedgerFilter(e, { ...f, to: '2026-12-08' })).toBeFalse();
    expect(matchesLedgerFilter(e, { ...f, method: 'card' })).toBeTrue();
    expect(matchesLedgerFilter(e, { ...f, method: 'cash' })).toBeFalse();
    expect(matchesLedgerFilter(e, { ...f, category: 'Diğer Gelir' })).toBeFalse();
    expect(matchesLedgerFilter(e, { ...f, minAmount: 150 })).toBeFalse();
    expect(matchesLedgerFilter(e, { ...f, maxAmount: 100 })).toBeTrue();
    expect(matchesLedgerFilter(e, { ...f, text: 'ahmet protein' })).toBeTrue();
    expect(matchesLedgerFilter(e, { ...f, text: 'mehmet' })).toBeFalse();
    expect(matchesLedgerFilter(e, { ...f, type: 'expense' })).toBeFalse();
    expect(matchesLedgerFilter(e, { ...f, type: 'expense' }, true)).toBeTrue();
  });

  it('counts active filters', () => {
    expect(activeLedgerFilterCount(EMPTY_LEDGER_FILTER)).toBe(0);
    expect(activeLedgerFilterCount({ ...EMPTY_LEDGER_FILTER, from: '2026-12-01', method: 'cash' })).toBe(2);
  });

  it('builds preset ranges', () => {
    const now = new Date(2026, 11, 9); // Çarşamba
    expect(presetRange('today', now)).toEqual({ from: '2026-12-09', to: '2026-12-09' });
    expect(presetRange('week', now)).toEqual({ from: '2026-12-07', to: '2026-12-09' });
    expect(presetRange('lastMonth', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('month', now)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('parses datetime-local as local time', () => {
    const d = fromDateTimeInput('2026-12-09T14:35');
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 11, 9, 14, 35]);
  });
});

describe('ledgerFetchRange', () => {
  it('asks only for the chosen days (to exclusive, local bounds)', () => {
    const r = ledgerFetchRange('2026-12-01', '2026-12-31')!;
    expect(r.from.getTime()).toBe(new Date(2026, 11, 1).getTime());
    expect(r.to.getTime()).toBe(new Date(2027, 0, 1).getTime());
  });

  it('runs to today when there is no end date', () => {
    const r = ledgerFetchRange('2026-12-01', '', new Date(2026, 11, 9, 15))!;
    expect(r.to.getTime()).toBe(new Date(2026, 11, 10).getTime());
  });

  it('reads everything without a start or for very long ranges', () => {
    expect(ledgerFetchRange('', '2026-12-31')).toBeNull();
    expect(ledgerFetchRange('2024-01-01', '2026-12-31')).toBeNull();
  });
});
