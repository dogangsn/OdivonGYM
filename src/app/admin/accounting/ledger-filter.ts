import { AccountingEntry } from '../../core/models/accounting-entry.model';
import { DateLike, toDateInput, toJsDate } from '../../shared/ui/ui-utils';

/** Kasa defteri filtreleri. Boş alan = filtre yok. Tarihler "yyyy-MM-dd" (yerel gün). */
export interface LedgerFilter {
  from: string;
  to: string;
  type: 'all' | 'income' | 'expense';
  method: string; // '' | LedgerMethod
  category: string;
  source: string; // '' | LedgerSource
  minAmount: number | null;
  maxAmount: number | null;
  text: string;
}

export const EMPTY_LEDGER_FILTER: LedgerFilter = {
  from: '',
  to: '',
  type: 'all',
  method: '',
  category: '',
  source: '',
  minAmount: null,
  maxAmount: null,
  text: '',
};

export type LedgerMethod = 'cash' | 'card' | 'transfer' | 'wallet' | 'promotion' | 'other' | 'none';

export const LEDGER_METHOD_LABEL: Record<LedgerMethod, string> = {
  cash: 'Nakit',
  card: 'Kart / POS',
  transfer: 'Havale / EFT',
  wallet: 'E-Cüzdan',
  promotion: 'Promosyon / İkram',
  other: 'Diğer',
  none: 'Belirtilmemiş',
};

/** Sunucu farklı yazımlar kullanabiliyor (pos, kart, havale…); gün sonu kapanışıyla aynı gruplama. */
export function ledgerMethod(raw: unknown): LedgerMethod {
  if (raw == null || raw === '') return 'none';
  const m = String(raw).toLowerCase().trim();
  if (m === 'cash' || m === 'nakit') return 'cash';
  if (m.includes('promo') || m.includes('ikram')) return 'promotion';
  if (m.includes('card') || m.includes('pos') || m.includes('kart')) return 'card';
  if (m.includes('transfer') || m.includes('havale') || m.includes('eft') || m.includes('bank')) return 'transfer';
  if (m.includes('wallet') || m.includes('cüzdan') || m === 'cuzdan') return 'wallet';
  return 'other';
}

export type LedgerSource = 'manual' | 'membership' | 'product' | 'tab' | 'receivable' | 'referral' | 'e-invoice' | 'other';

export const LEDGER_SOURCE_LABEL: Record<LedgerSource, string> = {
  manual: 'Elle girilen',
  membership: 'Üyelik / Paket satışı',
  product: 'Market / Ürün satışı',
  tab: 'Adisyon (açık hesap)',
  receivable: 'Taksit / Borç tahsilatı',
  referral: 'Referans',
  'e-invoice': 'E-Fatura',
  other: 'Diğer',
};

export function ledgerSource(entry: Pick<AccountingEntry, 'referenceType'>): LedgerSource {
  const r = String(entry.referenceType ?? '').toLowerCase();
  if (!r || r === 'other') return 'manual';
  if (r === 'membership' || r === 'package' || r === 'pt' || r === 'class') return 'membership';
  if (r === 'product' || r === 'product-sale') return 'product';
  if (r === 'exit-payment-sale') return 'tab';
  if (r === 'receivable') return 'receivable';
  if (r === 'referral') return 'referral';
  if (r === 'e-invoice') return 'e-invoice';
  return 'other';
}

/**
 * Kaydın gösterilecek anı. Elle girilen eski kayıtlarda tarih gün başına (00:00) yazılıyordu;
 * o durumda aynı gün oluşturulduysa saati oluşturulma anından alırız.
 */
export function ledgerMoment(entry: { entryDate?: DateLike; createdAt?: DateLike }): Date | null {
  const d = toJsDate(entry.entryDate);
  if (!d) return toJsDate(entry.createdAt);
  if (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0) {
    const created = toJsDate(entry.createdAt);
    if (created && toDateInput(created) === toDateInput(d)) return created;
  }
  return d;
}

function norm(s: unknown): string {
  return String(s ?? '').toLocaleLowerCase('tr-TR');
}

/** Tür hariç tüm filtreler (KPI kartları gelir/gider/neti birlikte göstersin diye ayrı). */
export function matchesLedgerFilter(entry: AccountingEntry, f: LedgerFilter, ignoreType = false): boolean {
  if (!ignoreType && f.type !== 'all' && entry.type !== f.type) return false;
  if (f.from || f.to) {
    const day = toDateInput(ledgerMoment(entry));
    if (!day) return false;
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
  }
  if (f.method && ledgerMethod(entry.paymentMethod) !== f.method) return false;
  if (f.category && entry.category !== f.category) return false;
  if (f.source && ledgerSource(entry) !== f.source) return false;
  const amount = Number(entry.amount) || 0;
  if (f.minAmount != null && amount < f.minAmount) return false;
  if (f.maxAmount != null && amount > f.maxAmount) return false;
  const q = norm(f.text).trim();
  if (q) {
    const hay = norm(
      [entry.description, entry.category, entry.notes, entry.recipientName, entry.recipientVknOrTckn, entry.invoiceNumber].join(' '),
    );
    if (!q.split(/\s+/).every((part) => hay.includes(part))) return false;
  }
  return true;
}

export function activeLedgerFilterCount(f: LedgerFilter): number {
  let n = 0;
  if (f.from || f.to) n++;
  if (f.type !== 'all') n++;
  if (f.method) n++;
  if (f.category) n++;
  if (f.source) n++;
  if (f.minAmount != null || f.maxAmount != null) n++;
  if (f.text.trim()) n++;
  return n;
}

export type LedgerPreset = 'today' | 'yesterday' | 'week' | 'month' | 'lastMonth' | 'last30' | 'year';

export const LEDGER_PRESETS: { id: LedgerPreset; label: string }[] = [
  { id: 'today', label: 'Bugün' },
  { id: 'yesterday', label: 'Dün' },
  { id: 'week', label: 'Bu hafta' },
  { id: 'month', label: 'Bu ay' },
  { id: 'lastMonth', label: 'Geçen ay' },
  { id: 'last30', label: 'Son 30 gün' },
  { id: 'year', label: 'Bu yıl' },
];

/** Hazır aralık (hafta pazartesi başlar). */
export function presetRange(preset: LedgerPreset, now = new Date()): { from: string; to: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const day = (yy: number, mm: number, dd: number) => toDateInput(new Date(yy, mm, dd));
  switch (preset) {
    case 'today':
      return { from: day(y, m, d), to: day(y, m, d) };
    case 'yesterday':
      return { from: day(y, m, d - 1), to: day(y, m, d - 1) };
    case 'week': {
      const offset = (now.getDay() + 6) % 7;
      return { from: day(y, m, d - offset), to: day(y, m, d) };
    }
    case 'month':
      return { from: day(y, m, 1), to: day(y, m + 1, 0) };
    case 'lastMonth':
      return { from: day(y, m - 1, 1), to: day(y, m, 0) };
    case 'last30':
      return { from: day(y, m, d - 29), to: day(y, m, d) };
    case 'year':
      return { from: day(y, 0, 1), to: day(y, 11, 31) };
  }
}

/** "yyyy-MM-ddTHH:mm" (datetime-local) metnini yerel saatle Date'e çevirir. */
export function fromDateTimeInput(value: string): Date {
  const [datePart, timePart = '00:00'] = value.split('T');
  const [y, mo, dd] = datePart.split('-').map(Number);
  const [h, mi] = timePart.split(':').map(Number);
  return new Date(y, mo - 1, dd, h || 0, mi || 0);
}

/** Sunucunun tek istekte izin verdiği en uzun dönem (MainApi MAX_ACCOUNTING_RANGE_MS ile aynı). */
export const MAX_FETCH_RANGE_DAYS = 400;

/**
 * Filtredeki tarihlerden sunucuya sorulacak [from, to) aralığı (yerel gün sınırları). Başlangıç
 * yoksa ya da aralık çok uzunsa `null`: o zaman bütün kayıtlar okunur.
 */
export function ledgerFetchRange(fromDay: string, toDay: string, now = new Date()): { from: Date; to: Date } | null {
  if (!fromDay) return null;
  const parse = (day: string) => {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  let from = parse(fromDay);
  let last = toDay ? parse(toDay) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (Number.isNaN(from.getTime()) || Number.isNaN(last.getTime())) return null;
  if (last < from) [from, last] = [last, from];
  const to = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
  if (to.getTime() - from.getTime() > MAX_FETCH_RANGE_DAYS * 86_400_000) return null;
  return { from, to };
}
