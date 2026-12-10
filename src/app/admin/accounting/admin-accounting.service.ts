import { Injectable, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Observable, Subject, firstValueFrom, startWith, switchMap } from 'rxjs';
import { AccountingApi, AccountingTotals } from '../../core/api/accounting.api';
import { ListCache, TenantListCache } from '../../core/api/list-cache';
import { tenantReload } from '../../core/api/unwrap';
import { AuthService } from '../../core/auth/auth.service';
import { AccountingEntry, CreateAccountingEntryInput } from '../../core/models/accounting-entry.model';
import {
  SubmitDailyCloseDto,
  DailyCloseReminderSettings,
  UpdateDailyCloseReminderSettingsDto,
} from '../../core/models/daily-close.model';

export interface AccountingCategory {
  id?: string;
  tenantId: string;
  name: string;
  type: 'income' | 'expense' | 'both';
  createdAt?: unknown;
}

@Injectable({ providedIn: 'root' })
export class AdminAccountingService {
  private readonly api = inject(AccountingApi);
  private readonly auth = inject(AuthService);
  private readonly profile$ = toObservable(this.auth.profile);
  /** Categories only: entries are a shared list (one copy for every screen). */
  private readonly reload$ = new Subject<void>();
  private readonly entries = new TenantListCache(
    new ListCache<AccountingEntry>(
      { all: () => firstValueFrom(this.api.list()), changes: (since) => this.api.changes(since) },
      { key: (entry) => entry.id, label: 'Muhasebe kayıtları' },
    ),
  );

  /**
   * Accounting, overview and reports share one entry list: loaded once per tab, then only the
   * changed entries (about one read) when a screen opens or after our own write. Entries written
   * elsewhere (POS sales, payments) arrive with the next change check.
   */
  watchEntries(): Observable<AccountingEntry[]> {
    return this.entries.watch(this.profile$);
  }

  /** Bumped after our own writes so open period lists fetch again. */
  private readonly written$ = new Subject<void>();

  /**
   * Only the entries dated in [from, to): the server reads just that period (≈ one read per
   * entry in it) instead of the whole collection. Fetched again after our own writes.
   */
  watchRange(from: Date, to: Date): Observable<AccountingEntry[]> {
    return this.written$.pipe(
      startWith(undefined),
      switchMap(() => this.api.range(from, to)),
    );
  }

  /** Bu zamana kadarki toplamlar (aylık özet sayaçlarından, kayıt okumadan); kendi yazımızdan sonra tazelenir. */
  watchTotals(): Observable<AccountingTotals> {
    return this.written$.pipe(
      startWith(undefined),
      switchMap(() => this.api.totals()),
    );
  }

  private entriesChanged(): void {
    void this.entries.current(this.auth.profile()?.tenantId)?.refresh();
    this.written$.next();
  }

  async addEntry(input: CreateAccountingEntryInput): Promise<string> {
    const created = await firstValueFrom(
      this.api.create({
        ...input,
        entryDate: input.entryDate.toISOString(),
      }),
    );
    this.entriesChanged();
    return created.id;
  }

  async updateEntry(id: string, input: Partial<CreateAccountingEntryInput>): Promise<void> {
    await firstValueFrom(
      this.api.update(id, {
        ...input,
        entryDate: input.entryDate ? input.entryDate.toISOString() : undefined,
      }),
    );
    this.entriesChanged();
  }

  async deleteEntry(id: string): Promise<void> {
    await firstValueFrom(this.api.remove(id));
    this.entriesChanged();
  }

  watchCategories(): Observable<AccountingCategory[]> {
    return tenantReload(this.profile$, this.reload$, () => this.api.listCategories() as Observable<AccountingCategory[]>);
  }

  async addCategory(name: string, type: 'income' | 'expense' | 'both'): Promise<string> {
    const created = await firstValueFrom(this.api.createCategory({ name: name.trim(), type }));
    this.reload$.next();
    return created.id ?? '';
  }

  async deleteCategory(id: string): Promise<void> {
    await firstValueFrom(this.api.removeCategory(id));
    this.reload$.next();
  }

  async seedDefaultCategoriesIfEmpty(): Promise<void> {
    const existing = await firstValueFrom(this.api.listCategories());
    if (existing.length) return;
    const defaults: { name: string; type: 'income' | 'expense' | 'both' }[] = [
      { name: 'Üyelik & Abonelik Satışı', type: 'income' },
      { name: 'Market & Ürün Satışı', type: 'income' },
      { name: 'Özel Ders (PT)', type: 'income' },
      { name: 'Kart & Depozito Geliri', type: 'income' },
      { name: 'Diğer Gelir', type: 'income' },
      { name: 'Salon Kirası', type: 'expense' },
      { name: 'Personel Maaşları', type: 'expense' },
      { name: 'Elektrik & Su & Isınma', type: 'expense' },
      { name: 'Ekipman & Bakım Onarım', type: 'expense' },
      { name: 'Temizlik & Hijyen Sarf', type: 'expense' },
      { name: 'Pazarlama & Reklam', type: 'expense' },
      { name: 'Vergi & Muhasebe', type: 'expense' },
      { name: 'Diğer Gider', type: 'expense' },
    ];
    for (const cat of defaults) {
      await this.addCategory(cat.name, cat.type);
    }
  }

  // Daily Close (Z Report)
  async getDailyClosePreview(date?: string, branchId?: string) {
    return firstValueFrom(this.api.getDailyClosePreview(date, branchId));
  }

  async submitDailyClose(input: SubmitDailyCloseDto) {
    const res = await firstValueFrom(this.api.submitDailyClose(input));
    this.reload$.next();
    return res;
  }

  async listDailyClosings(branchId?: string, limit = 50) {
    return firstValueFrom(this.api.listDailyClosings(branchId, limit));
  }

  async getDailyCloseById(id: string) {
    return firstValueFrom(this.api.getDailyCloseById(id));
  }

  async verifyDailyClose(id: string, notes?: string) {
    const res = await firstValueFrom(this.api.verifyDailyClose(id, notes));
    this.reload$.next();
    return res;
  }

  async getReminderSettings(): Promise<DailyCloseReminderSettings> {
    return firstValueFrom(this.api.getDailyCloseReminderSettings());
  }

  async updateReminderSettings(dto: UpdateDailyCloseReminderSettingsDto): Promise<DailyCloseReminderSettings> {
    return firstValueFrom(this.api.updateDailyCloseReminderSettings(dto));
  }

  // Expense Analytics
  async getExpenseAnalytics(params?: { startDate?: string; endDate?: string; branchId?: string }) {
    return firstValueFrom(this.api.getExpenseAnalytics(params));
  }
}

