import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { AccountingEntry } from '../models/accounting-entry.model';
import {
  GymDailyClosing,
  PreClosePreviewResponse,
  SubmitDailyCloseDto,
  ExpenseAnalyticsResponse,
  DailyCloseReminderSettings,
  UpdateDailyCloseReminderSettingsDto,
} from '../models/daily-close.model';
import { GymBank } from '../models/gym-bank.model';
import { allPages } from './all-pages';
import { fetchChanges } from './list-cache';
import { unwrapList } from './unwrap';

export interface AccountingCategoryDto {
  id?: string;
  tenantId?: string;
  name: string;
  type: 'income' | 'expense' | 'both';
}

export interface AccountingTotals {
  ready: boolean;
  income: number;
  expense: number;
  net: number;
  months: number;
}

@Injectable({ providedIn: 'root' })
export class AccountingApi {
  private readonly api = inject(ApiClient);

  list() {
    return allPages<AccountingEntry>(this.api, '/gym/accounting');
  }

  /**
   * Entries dated in [from, to) only (server reads just that period; max 400 days). Screens that
   * show one period use this instead of loading every entry the gym ever wrote.
   */
  range(from: Date, to: Date) {
    return this.api
      .get<AccountingEntry[]>('/gym/accounting/range', { from: from.toISOString(), to: to.toISOString() })
      .pipe(map((r) => unwrapList<AccountingEntry>(r.data)));
  }

  /** All-time totals from the monthly report counters (no entry reads). */
  totals() {
    return this.api
      .get<AccountingTotals>('/gym/accounting/totals')
      .pipe(map((r) => r.data));
  }

  /** Entries written since the cursor (deletions included). */
  changes(since: string) {
    return fetchChanges<AccountingEntry>(this.api, '/gym/accounting/changes', since);
  }

  create(body: unknown) {
    return this.api.post<AccountingEntry>('/gym/accounting', body).pipe(map((r) => r.data));
  }

  update(id: string, body: unknown) {
    return this.api.patch<AccountingEntry>(`/gym/accounting/${id}`, body).pipe(map((r) => r.data));
  }

  remove(id: string) {
    return this.api.delete<{ id: string }>(`/gym/accounting/${id}`).pipe(map((r) => r.data));
  }

  listCategories() {
    return allPages<AccountingCategoryDto>(this.api, '/gym/accounting/categories');
  }

  createCategory(body: unknown) {
    return this.api.post<AccountingCategoryDto>('/gym/accounting/categories', body).pipe(map((r) => r.data));
  }

  removeCategory(id: string) {
    return this.api.delete<{ id: string }>(`/gym/accounting/categories/${id}`).pipe(map((r) => r.data));
  }

  // Daily Close (Z Report)
  getDailyClosePreview(date?: string, branchId?: string) {
    return this.api
      .get<PreClosePreviewResponse>('/gym/daily-close/preview', {
        date: date || undefined,
        branchId: branchId || undefined,
      })
      .pipe(map((r) => r.data));
  }

  submitDailyClose(body: SubmitDailyCloseDto) {
    return this.api.post<GymDailyClosing>('/gym/daily-close', body).pipe(map((r) => r.data));
  }

  listDailyClosings(branchId?: string, limit = 50) {
    return this.api
      .get<GymDailyClosing[]>('/gym/daily-close', { branchId: branchId || undefined, limit })
      .pipe(map((r) => unwrapList<GymDailyClosing>(r.data)));
  }

  getDailyCloseById(id: string) {
    return this.api.get<GymDailyClosing>(`/gym/daily-close/${id}`).pipe(map((r) => r.data));
  }

  verifyDailyClose(id: string, notes?: string) {
    return this.api.post<GymDailyClosing>(`/gym/daily-close/${id}/verify`, { notes }).pipe(map((r) => r.data));
  }

  // Daily Close Reminder Settings
  getDailyCloseReminderSettings() {
    return this.api.get<DailyCloseReminderSettings>('/gym/daily-close/reminder-settings').pipe(map((r) => r.data));
  }

  updateDailyCloseReminderSettings(body: UpdateDailyCloseReminderSettingsDto) {
    return this.api.patch<DailyCloseReminderSettings>('/gym/daily-close/reminder-settings', body).pipe(map((r) => r.data));
  }

  // Contracted Banks & POS
  listBanks() {
    return this.api.get<GymBank[]>('/gym/banks').pipe(map((r) => unwrapList<GymBank>(r.data)));
  }

  getBankById(id: string) {
    return this.api.get<GymBank>(`/gym/banks/${id}`).pipe(map((r) => r.data));
  }

  createBank(body: unknown) {
    return this.api.post<GymBank>('/gym/banks', body).pipe(map((r) => r.data));
  }

  updateBank(id: string, body: unknown) {
    return this.api.patch<GymBank>(`/gym/banks/${id}`, body).pipe(map((r) => r.data));
  }

  deleteBank(id: string) {
    return this.api.delete<{ id: string }>(`/gym/banks/${id}`).pipe(map((r) => r.data));
  }

  // Expense Analytics
  getExpenseAnalytics(params?: { startDate?: string; endDate?: string; branchId?: string }) {
    return this.api
      .get<ExpenseAnalyticsResponse>('/gym/accounting/expenses/analytics', {
        startDate: params?.startDate,
        endDate: params?.endDate,
        branchId: params?.branchId,
      })
      .pipe(map((r) => r.data));
  }
}

