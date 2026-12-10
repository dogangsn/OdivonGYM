import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';

/** Rapor tablolarının alt sayfalama çubuğu (muhasebe ekranıyla aynı görünüm). */
@Component({
  selector: 'app-report-pager',
  standalone: true,
  imports: [FormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 dark:border-slate-800">
      <p class="text-xs text-slate-500 dark:text-slate-400 m-0">
        <strong class="text-slate-700 dark:text-slate-300">{{ total() ? start() + 1 : 0 }}–{{ end() }}</strong>
        / {{ total() }} {{ unit() }}
      </p>
      <div class="flex items-center gap-3">
        <div class="flex items-center gap-2">
          <label class="text-xs text-slate-500 dark:text-slate-400 font-medium hidden sm:inline">Sayfa Başına:</label>
          <select [ngModel]="pageSize()" (ngModelChange)="pageSizeChange.emit(+$event || 25)"
            class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 cursor-pointer shadow-2xs">
            @for (sz of sizes; track sz) {
              <option [value]="sz">{{ sz }}</option>
            }
          </select>
        </div>
        <div class="flex items-center gap-1">
          <button type="button" (click)="go(1)" [disabled]="page() === 1" title="İlk Sayfa" [class]="navClass">
            <mat-icon class="icon-size-4">first_page</mat-icon>
          </button>
          <button type="button" (click)="go(page() - 1)" [disabled]="page() === 1" title="Önceki Sayfa" [class]="navClass">
            <mat-icon class="icon-size-4">chevron_left</mat-icon>
          </button>
          @for (n of pages(); track n) {
            <button type="button" (click)="go(n)"
              class="min-w-8 h-8 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-2xs flex items-center justify-center"
              [class]="page() === n
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'">
              {{ n }}
            </button>
          }
          <button type="button" (click)="go(page() + 1)" [disabled]="page() === totalPages()" title="Sonraki Sayfa" [class]="navClass">
            <mat-icon class="icon-size-4">chevron_right</mat-icon>
          </button>
          <button type="button" (click)="go(totalPages())" [disabled]="page() === totalPages()" title="Son Sayfa" [class]="navClass">
            <mat-icon class="icon-size-4">last_page</mat-icon>
          </button>
        </div>
      </div>
    </div>
  `,
})
export class ReportPager {
  readonly total = input.required<number>();
  /** İstenen sayfa (1'den); toplamdan büyükse son sayfa gösterilir. */
  readonly currentPage = input.required<number>();
  readonly pageSize = input.required<number>();
  readonly unit = input('kayıt');
  readonly pageChange = output<number>();
  readonly pageSizeChange = output<number>();

  protected readonly sizes = PAGE_SIZES;
  protected readonly navClass =
    'w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-all cursor-pointer shadow-2xs';

  protected readonly totalPages = computed(() => pageCount(this.total(), this.pageSize()));
  protected readonly page = computed(() => clampPage(this.currentPage(), this.total(), this.pageSize()));
  protected readonly start = computed(() => (this.page() - 1) * this.pageSize());
  protected readonly end = computed(() => Math.min(this.start() + this.pageSize(), this.total()));
  protected readonly pages = computed<number[]>(() => {
    const total = this.totalPages();
    let first = Math.max(1, this.page() - 2);
    const last = Math.min(total, first + 4);
    first = Math.max(1, last - 4);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });

  protected go(n: number): void {
    this.pageChange.emit(Math.min(Math.max(1, n), this.totalPages()));
  }
}

export const PAGE_SIZES = [10, 25, 50, 100];

export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

export function clampPage(page: number, total: number, size: number): number {
  return Math.min(Math.max(1, page), pageCount(total, size));
}

/** Listenin gösterilen sayfası (sayfa toplamı aşarsa son sayfa). */
export function pageSlice<T>(list: readonly T[], page: number, size: number): T[] {
  const p = clampPage(page, list.length, size);
  return list.slice((p - 1) * size, p * size);
}
