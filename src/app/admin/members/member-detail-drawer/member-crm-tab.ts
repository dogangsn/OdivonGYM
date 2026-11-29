import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { MemberCrmApi, MemberCrmChannel, MemberCrmEntry } from '../../../core/api/member-crm.api';
import { toAppError } from '../../../shared/models/app-error.model';
import { formatDateTime } from '../../../shared/ui/ui-utils';

type CrmFilter = 'all' | 'email' | 'sms' | 'whatsapp' | 'in_app';

const FILTERS: { id: CrmFilter; label: string }[] = [
  { id: 'all', label: 'Tümü' },
  { id: 'email', label: 'E-posta' },
  { id: 'sms', label: 'SMS' },
  { id: 'whatsapp', label: 'WhatsApp & Telefon' },
  { id: 'in_app', label: 'Uygulama bildirimi' },
];

const CHANNEL: Record<MemberCrmChannel, { label: string; icon: string; tone: string }> = {
  email: { label: 'E-posta', icon: 'mail', tone: 'bg-indigo-50 text-indigo-600' },
  sms: { label: 'SMS', icon: 'sms', tone: 'bg-sky-50 text-sky-600' },
  whatsapp: { label: 'WhatsApp', icon: 'chat', tone: 'bg-emerald-50 text-emerald-600' },
  phone: { label: 'Telefon', icon: 'call', tone: 'bg-amber-50 text-amber-600' },
  in_app: { label: 'Uygulama bildirimi', icon: 'notifications', tone: 'bg-violet-50 text-violet-600' },
};

const REMINDER_TYPE: Record<string, string> = {
  membership_expiring: 'Üyelik bitiş hatırlatması',
  debt_overdue: 'Geciken borç hatırlatması',
  inactive_member: 'Uzun süredir gelmeyen üye',
  birthday: 'Doğum günü kutlaması',
};

const STATUS: Record<MemberCrmEntry['status'], { label: string; tone: string }> = {
  sent: { label: 'Gönderildi', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  failed: { label: 'Gönderilemedi', tone: 'bg-rose-50 text-rose-700 border-rose-200' },
  opened: { label: 'Açıldı', tone: 'bg-slate-50 text-slate-600 border-slate-200' },
  skipped: { label: 'Gönderilmedi', tone: 'bg-amber-50 text-amber-700 border-amber-200' },
};

const ERRORS: Record<string, string> = {
  no_phone: 'Üyenin telefonu yok',
  no_email: 'Üyenin e-postası yok',
  provider_failed: 'E-posta sağlayıcısı gönderemedi',
  template_disabled: 'Otomatik hoş geldin e-postası kapalı',
};

interface CrmRow {
  entry: MemberCrmEntry;
  at: string;
  title: string;
  channel: { label: string; icon: string; tone: string };
  status: { label: string; tone: string };
  detail: string | null;
  meta: string;
  filter: CrmFilter;
}

/**
 * Üye detayı → "CRM" sekmesi: hoş geldin e-postasını tekrar gönderme (isteğe bağlı yeni geçici
 * şifreyle) ve üyeye giden her şeyin geçmişi: e-postalar, otomatik hatırlatmalar (uygulama
 * bildirimi + SMS durumu), WhatsApp / telefon temasları.
 */
@Component({
  selector: 'app-member-crm-tab',
  standalone: true,
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="space-y-4">
      <!-- Hoş geldin e-postası -->
      <div class="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs">
        <div class="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div class="flex items-start gap-3 min-w-0">
            <span class="w-10 h-10 shrink-0 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <mat-icon>forward_to_inbox</mat-icon>
            </span>
            <div class="min-w-0">
              <h4 class="text-sm font-black text-slate-900 m-0">Hoş Geldin E-postası</h4>
              @if (email()) {
                <p class="text-xs text-slate-500 mt-0.5 mb-0 break-all">{{ email() }}</p>
              } @else {
                <p class="text-xs text-rose-600 mt-0.5 mb-0">Üyenin e-posta adresi yok. Önce profilden e-posta ekleyin.</p>
              }
              <p class="text-[11px] text-slate-400 mt-1 mb-0">{{ lastWelcomeText() }}</p>
            </div>
          </div>

          <div class="flex flex-col items-stretch md:items-end gap-2 shrink-0">
            <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
              <input type="checkbox" class="w-4 h-4 accent-indigo-600 cursor-pointer" [checked]="resetPassword()"
                (change)="toggleReset($any($event.target).checked)" [disabled]="sending() || !email()" />
              Yeni geçici şifre oluştur ve maile ekle
            </label>
            @if (resetPassword()) {
              <p class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 m-0 md:max-w-xs">
                Üyenin mevcut şifresi geçersiz olur; üye yeni şifreyle giriş yapar.
              </p>
            }
            <button type="button" (click)="send()" [disabled]="sending() || !email()"
              class="px-4 py-2 rounded-xl text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer border-none disabled:opacity-50 disabled:cursor-not-allowed"
              [class]="confirming() ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-600 hover:bg-indigo-700'">
              <mat-icon class="icon-size-4">send</mat-icon>
              <span>{{ sending() ? 'Gönderiliyor…' : confirming() ? 'Eminim, şifreyi sıfırla ve gönder' : 'Tekrar Gönder' }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Geçmiş -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h4 class="text-sm font-black text-slate-900 m-0">İletişim Geçmişi</h4>
          <p class="text-xs text-slate-500 mt-0.5 mb-0">Üyeye giden e-posta, SMS, uygulama bildirimi ve WhatsApp / telefon temasları.</p>
        </div>
        <button type="button" (click)="reload()" [disabled]="loading()"
          class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer border-none self-start">
          <mat-icon class="icon-size-4">refresh</mat-icon>
          <span>Yenile</span>
        </button>
      </div>

      @if (!smsLive() && hasSms()) {
        <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 flex items-start gap-2">
          <mat-icon class="icon-size-4 shrink-0">info</mat-icon>
          <span>SMS gönderimi şu an deneme modunda: "Gönderildi" görünen SMS'ler operatöre iletilmedi. Gerçek SMS entegrasyonu canlıya alındığında burada gerçek durum görünür.</span>
        </div>
      }

      <div class="flex flex-wrap gap-1.5">
        @for (f of filters; track f.id) {
          <button type="button" (click)="filter.set(f.id)"
            class="px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors"
            [class]="filter() === f.id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'">
            {{ f.label }} @if (counts()[f.id]) { <span class="opacity-70">({{ counts()[f.id] }})</span> }
          </button>
        }
      </div>

      @if (error()) {
        <div class="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">{{ error() }}</div>
      } @else if (visible().length === 0) {
        <div class="p-8 text-center bg-white rounded-2xl border border-slate-200/80">
          <mat-icon class="icon-size-10 text-slate-300 mx-auto mb-2">forum</mat-icon>
          <p class="text-sm font-bold text-slate-700 m-0">{{ loading() ? 'Yükleniyor…' : 'Henüz kayıt yok' }}</p>
          @if (!loading()) {
            <p class="text-xs text-slate-400 mt-1 mb-0">Bu özellikten sonra gönderilen e-postalar ve WhatsApp / telefon temasları burada görünür.</p>
          }
        </div>
      } @else {
        <ol class="relative m-0 p-0 list-none border-l-2 border-slate-100 ml-4 space-y-3">
          @for (row of visible(); track row.entry.id) {
            <li class="relative pl-6">
              <span class="absolute -left-[15px] top-2 w-7 h-7 rounded-full flex items-center justify-center ring-4 ring-white" [class]="row.channel.tone">
                <mat-icon class="icon-size-4">{{ row.channel.icon }}</mat-icon>
              </span>
              <div class="p-3.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div class="flex flex-wrap items-center gap-2 min-w-0">
                    <p class="text-xs font-bold text-slate-800 m-0">{{ row.title }}</p>
                    <span class="px-2 py-0.5 rounded-full border text-[10px] font-bold" [class]="row.status.tone">{{ row.status.label }}</span>
                  </div>
                  <span class="text-[11px] text-slate-400 font-medium whitespace-nowrap">{{ row.at }}</span>
                </div>
                <p class="text-[11px] text-slate-500 m-0 mt-0.5">{{ row.meta }}</p>
                @if (row.detail) {
                  <p class="text-[11px] text-slate-600 m-0 mt-1.5 p-2 rounded-lg bg-slate-50 border border-slate-100 whitespace-pre-line line-clamp-4">{{ row.detail }}</p>
                }
                @if (row.entry.resendable) {
                  <div class="mt-2">
                    <button type="button" (click)="resendFromRow()" [disabled]="sending() || !email()"
                      class="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer border-none disabled:opacity-50">
                      <mat-icon class="icon-size-3">replay</mat-icon>
                      <span>Tekrar gönder</span>
                    </button>
                  </div>
                }
              </div>
            </li>
          }
        </ol>
      }
    </div>
  `,
})
export class MemberCrmTab {
  private readonly api = inject(MemberCrmApi);
  private readonly snackBar = inject(MatSnackBar);

  readonly memberId = input.required<string>();
  readonly email = input<string | null | undefined>(null);

  protected readonly filters = FILTERS;
  protected readonly filter = signal<CrmFilter>('all');
  protected readonly loading = signal(false);
  protected readonly sending = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly smsLive = signal(true);
  protected readonly resetPassword = signal(false);
  protected readonly confirming = signal(false);
  private readonly entries = signal<MemberCrmEntry[]>([]);

  private readonly rows = computed(() => this.entries().map(toRow));
  protected readonly visible = computed(() => {
    const filter = this.filter();
    return filter === 'all' ? this.rows() : this.rows().filter((row) => row.filter === filter);
  });
  protected readonly counts = computed(() => {
    const counts: Record<CrmFilter, number> = { all: 0, email: 0, sms: 0, whatsapp: 0, in_app: 0 };
    for (const row of this.rows()) {
      counts.all += 1;
      counts[row.filter] += 1;
    }
    return counts;
  });
  protected readonly hasSms = computed(() => this.entries().some((e) => e.channel === 'sms' && e.status === 'sent'));
  protected readonly lastWelcomeText = computed(() => {
    const last = this.entries().find((e) => e.kind === 'welcome' && e.channel === 'email');
    if (!last) return 'Bu üyeye gönderilmiş hoş geldin e-postası kaydı yok.';
    return `Son gönderim: ${formatDateTime(last.at)} · ${STATUS[last.status].label}`;
  });

  constructor() {
    effect(() => {
      const id = this.memberId();
      untracked(() => {
        this.entries.set([]);
        this.resetPassword.set(false);
        this.confirming.set(false);
        if (id) void this.fetch(id);
      });
    });
  }

  protected reload(): void {
    void this.fetch(this.memberId());
  }

  protected toggleReset(checked: boolean): void {
    this.resetPassword.set(checked);
    this.confirming.set(false);
  }

  protected resendFromRow(): void {
    this.resetPassword.set(false);
    this.confirming.set(false);
    void this.send();
  }

  protected async send(): Promise<void> {
    if (this.sending() || !this.email()) return;
    if (this.resetPassword() && !this.confirming()) {
      this.confirming.set(true);
      return;
    }
    const memberId = this.memberId();
    this.sending.set(true);
    try {
      const result = await firstValueFrom(this.api.resendWelcome(memberId, this.resetPassword()));
      if (result?.status === 'sent') {
        this.snackBar.open(
          result.passwordReset ? 'Hoş geldin e-postası yeni geçici şifreyle gönderildi.' : 'Hoş geldin e-postası gönderildi.',
          'Kapat',
          { duration: 3500 },
        );
      } else {
        this.snackBar.open(`E-posta gönderilemedi: ${ERRORS[result?.reason ?? ''] ?? 'bilinmeyen hata'}.`, 'Kapat', { duration: 5000 });
      }
      this.resetPassword.set(false);
      this.confirming.set(false);
      if (memberId === this.memberId()) await this.fetch(memberId);
    } catch (err) {
      const error = toAppError(err);
      this.snackBar.open(
        error.status === 403 ? 'Bu işlem için üye düzenleme yetkisi gerekir.' : error.message || 'E-posta gönderilemedi.',
        'Kapat',
        { duration: 5000 },
      );
    } finally {
      this.sending.set(false);
    }
  }

  private async fetch(memberId: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const page = await firstValueFrom(this.api.timeline(memberId));
      if (memberId !== this.memberId()) return;
      this.entries.set(page.items);
      this.smsLive.set(page.smsLive);
    } catch (err) {
      const error = toAppError(err);
      this.error.set(error.status === 403 ? 'İletişim geçmişini görme yetkiniz yok.' : error.message || 'İletişim geçmişi yüklenemedi.');
    } finally {
      this.loading.set(false);
    }
  }
}

function toRow(entry: MemberCrmEntry): CrmRow {
  const channel = CHANNEL[entry.channel] ?? CHANNEL.email;
  return {
    entry,
    at: formatDateTime(entry.at),
    title: titleOf(entry),
    channel,
    status: STATUS[entry.status] ?? STATUS.sent,
    detail: detailOf(entry),
    meta: metaOf(entry, channel.label),
    filter: entry.channel === 'phone' ? 'whatsapp' : (entry.channel as CrmFilter),
  };
}

function titleOf(entry: MemberCrmEntry): string {
  if (entry.kind === 'welcome') {
    if (entry.trigger === 'signup') return 'Hoş geldin e-postası (kayıt sırasında)';
    return entry.passwordReset ? 'Hoş geldin e-postası tekrar gönderildi · yeni geçici şifre' : 'Hoş geldin e-postası tekrar gönderildi';
  }
  if (entry.kind === 'contact') return entry.channel === 'whatsapp' ? 'WhatsApp sohbeti açıldı' : 'Üye arandı';
  return REMINDER_TYPE[entry.type ?? ''] ?? entry.subject ?? 'Otomatik hatırlatma';
}

function detailOf(entry: MemberCrmEntry): string | null {
  if (entry.kind === 'welcome') return entry.subject ? `Konu: ${entry.subject}` : null;
  if (entry.kind === 'reminder') {
    const text = [entry.subject, entry.body].filter(Boolean).join('\n');
    return text || null;
  }
  return entry.body;
}

function metaOf(entry: MemberCrmEntry, channelLabel: string): string {
  const parts = [channelLabel];
  if (entry.to) parts.push(entry.to);
  if (entry.trigger === 'system') parts.push('Sistem · otomatik');
  else if (entry.actorEmail) parts.push(entry.actorEmail);
  if (entry.error) parts.push(ERRORS[entry.error] ?? entry.error);
  return parts.join(' · ');
}
