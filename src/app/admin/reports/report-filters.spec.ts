import { ShopSale } from '../../core/models/shop-product.model';
import { activeSalesFilterCount, EMPTY_SALES_FILTER, inDayRange, matchesSalesFilter, peakBuckets } from './report-filters';
import { clampPage, pageSlice } from './report-pager';

const sale = (patch: Partial<ShopSale>): ShopSale =>
  ({
    id: 's1',
    productName: 'Su',
    quantity: 1,
    unitPrice: 20,
    totalAmount: 20,
    paymentMethod: 'cash',
    status: 'completed',
    ...patch,
  }) as ShopSale;

describe('report sales filter', () => {
  it('filters by method, status, product (cart lines too), amount and text', () => {
    const cart = sale({ id: 'c1', productName: 'Sepet', items: [{ productName: 'Protein Bar', quantity: 2, unitPrice: 75 }], totalAmount: 150, paymentMethod: 'card' });
    const f = { ...EMPTY_SALES_FILTER };
    expect(matchesSalesFilter(cart, { ...f, method: 'card' })).toBe(true);
    expect(matchesSalesFilter(cart, { ...f, method: 'cash' })).toBe(false);
    expect(matchesSalesFilter(cart, { ...f, product: 'Protein Bar' })).toBe(true);
    expect(matchesSalesFilter(cart, { ...f, minAmount: 200 })).toBe(false);
    expect(matchesSalesFilter(cart, { ...f, maxAmount: 150 })).toBe(true);
    expect(matchesSalesFilter(cart, { ...f, text: 'protein' })).toBe(true);
    expect(matchesSalesFilter(sale({ status: 'refunded' }), { ...f, status: 'completed' })).toBe(false);
    expect(matchesSalesFilter(sale({ status: 'refunded' }), { ...f, status: 'completed' }, true)).toBe(true);
    expect(activeSalesFilterCount({ ...f, method: 'card', minAmount: 1, maxAmount: 2 })).toBe(2);
  });

  it('checks local day ranges', () => {
    const d = new Date(2026, 11, 10, 23, 30);
    expect(inDayRange(d, '2026-12-10', '2026-12-10')).toBe(true);
    expect(inDayRange(d, '2026-12-11', '')).toBe(false);
    expect(inDayRange(null, '', '')).toBe(true);
  });

  it('groups hours into report buckets, night wraps past midnight', () => {
    const hours = new Array(24).fill(0);
    hours[7] = 2;
    hours[19] = 4;
    hours[23] = 1;
    hours[2] = 1;
    const b = peakBuckets(hours);
    expect(b.map((x) => x.count)).toEqual([2, 0, 0, 0, 4, 2]);
    expect(b[4].percentage).toBe(100);
  });

  it('pages lists and clamps a page past the end', () => {
    const list = Array.from({ length: 23 }, (_, i) => i);
    expect(pageSlice(list, 3, 10)).toEqual([20, 21, 22]);
    expect(pageSlice(list, 9, 10)).toEqual([20, 21, 22]);
    expect(clampPage(0, 0, 10)).toBe(1);
  });
});
