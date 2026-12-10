import { ShopSale } from '../../core/models/shop-product.model';
import { DateLike, toDateInput, toJsDate } from '../../shared/ui/ui-utils';

/** Market satışları filtresi. Boş alan = filtre yok. Dönem (tarih) ekranın üst çubuğundan gelir. */
export interface SalesFilter {
  method: string; // '' | 'cash' | 'card' | 'wallet' | 'transfer'
  status: string; // '' | 'completed' | 'refunded'
  product: string;
  minAmount: number | null;
  maxAmount: number | null;
  text: string;
}

export const EMPTY_SALES_FILTER: SalesFilter = {
  method: '',
  status: '',
  product: '',
  minAmount: null,
  maxAmount: null,
  text: '',
};

export const SALE_STATUS_LABEL: Record<string, string> = {
  completed: 'Tamamlandı',
  refunded: 'İade Edildi',
  pending: 'Bekliyor',
};

/** Satışın anı (saleDate, yoksa oluşturulma). */
export function saleMoment(sale: { saleDate?: DateLike; createdAt?: DateLike }): Date | null {
  return toJsDate(sale.saleDate) ?? toJsDate(sale.createdAt);
}

/** Satıştaki ürün adları (sepetli satışlarda kalemler). */
export function saleProductNames(sale: Pick<ShopSale, 'productName' | 'items'>): string[] {
  const names = new Set<string>();
  if (sale.productName) names.add(sale.productName);
  for (const item of sale.items ?? []) if (item.productName) names.add(item.productName);
  return [...names];
}

/** "yyyy-MM-dd" gün aralığında mı (boş uç = sınırsız). */
export function inDayRange(moment: Date | null, from: string, to: string): boolean {
  if (!from && !to) return true;
  const day = toDateInput(moment);
  if (!day) return false;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

function norm(s: unknown): string {
  return String(s ?? '').toLocaleLowerCase('tr-TR');
}

/** Durum hariç tüm filtreler (KPI kartları tamamlanan ve iadeyi birlikte gösterir). */
export function matchesSalesFilter(sale: ShopSale, f: SalesFilter, ignoreStatus = false): boolean {
  if (!ignoreStatus && f.status && sale.status !== f.status) return false;
  if (f.method && (sale.paymentMethod || 'cash') !== f.method) return false;
  if (f.product && !saleProductNames(sale).includes(f.product)) return false;
  const amount = Number(sale.totalAmount) || 0;
  if (f.minAmount != null && amount < f.minAmount) return false;
  if (f.maxAmount != null && amount > f.maxAmount) return false;
  const q = norm(f.text).trim();
  if (q) {
    const hay = norm([...saleProductNames(sale), sale.notes, sale.id].join(' '));
    if (!q.split(/\s+/).every((part) => hay.includes(part))) return false;
  }
  return true;
}

export function activeSalesFilterCount(f: SalesFilter): number {
  let n = 0;
  if (f.method) n++;
  if (f.status) n++;
  if (f.product) n++;
  if (f.minAmount != null || f.maxAmount != null) n++;
  if (f.text.trim()) n++;
  return n;
}

/** Turnike özeti sunucuda en fazla bu kadar günlük dönem için hesaplanır (MainApi MAX_RANGE_DAYS). */
export const MAX_TURNSTILE_DAYS = 92;

/** Saat (0..23) dağılımını raporun saat dilimlerine toplar. */
export function peakBuckets(hours: readonly number[]): { label: string; count: number; percentage: number }[] {
  const buckets = [
    { label: '06:00 - 09:00 (Erken Sabah)', from: 6, to: 9 },
    { label: '09:00 - 12:00 (Kuşluk)', from: 9, to: 12 },
    { label: '12:00 - 15:00 (Öğle Arası)', from: 12, to: 15 },
    { label: '15:00 - 18:00 (Öğleden Sonra)', from: 15, to: 18 },
    { label: '18:00 - 21:00 (Pik Akşam)', from: 18, to: 21 },
    { label: '21:00 - 06:00 (Gece)', from: 21, to: 30 },
  ].map((b) => {
    let count = 0;
    for (let h = b.from; h < b.to; h++) count += hours[h % 24] ?? 0;
    return { label: b.label, count };
  });
  const max = Math.max(...buckets.map((b) => b.count), 1);
  return buckets.map((b) => ({ ...b, percentage: Math.round((b.count / max) * 100) }));
}

/** CSV hücresi (noktalı virgül ayraçlı, Excel uyumlu). */
export function csvCell(v: unknown): string {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

/** Yerel "gg.aa.yyyy" ve "ss:dd". */
export function csvDateTime(d: Date | null): [string, string] {
  if (!d) return ['', ''];
  const pad = (n: number) => String(n).padStart(2, '0');
  return [`${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`, `${pad(d.getHours())}:${pad(d.getMinutes())}`];
}
