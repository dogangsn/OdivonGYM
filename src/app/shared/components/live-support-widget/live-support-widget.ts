import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';
import { SupportChatApi, SupportConversation, SupportMessage } from '../../../core/api/support-chat.api';
import { LiveChannelService } from '../../../core/live/live-channel.service';

/** Canlı kanal kapalıyken ve pencere açıkken yedek yoklama aralığı. */
const FALLBACK_POLL_MS = 30_000;

/**
 * Odivon Canlı Destek balonu (personel için). Mesajlar MainAPI support/chat uçlarından gelir; yeni
 * yanıt canlı kanalda `support.chat:{id}` sinyaliyle haber verilir, sürekli yoklama yapılmaz.
 */
@Component({
  selector: 'app-live-support-widget',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fixed z-[60] right-4 bottom-20 lg:bottom-5 flex flex-col items-end gap-3 print:hidden">
      @if (open()) {
        <div
          class="w-[calc(100vw-2rem)] sm:w-96 h-[min(32rem,calc(100vh-8rem))] flex flex-col rounded-2xl overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          role="dialog"
          aria-label="Odivon Canlı Destek"
        >
          <div class="px-4 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white flex items-center justify-between">
            <div>
              <div class="text-sm font-bold">Odivon Canlı Destek</div>
              <div class="text-[11px] opacity-80">
                {{ conversation()?.status === 'closed' ? 'Görüşme kapandı; yazarsanız yeniden açılır' : 'Ekibimiz en kısa sürede yanıtlar' }}
              </div>
            </div>
            <button type="button" (click)="toggle()" class="p-1 rounded-lg hover:bg-white/15 cursor-pointer" aria-label="Kapat">
              <mat-icon class="icon-size-5">close</mat-icon>
            </button>
          </div>

          <div #scroller class="flex-1 overflow-y-auto px-3 py-3 space-y-2 bg-slate-50 dark:bg-slate-950/40">
            @if (!messages().length) {
              <div class="text-center text-xs text-slate-500 dark:text-slate-400 px-4 py-8">
                Merhaba! Programla ilgili sorunuzu yazın, Odivon destek ekibi buradan yanıtlasın.
              </div>
            }
            @for (m of messages(); track m.id) {
              @if (m.author === 'system') {
                <div class="text-center text-[10px] text-slate-400 py-1">{{ m.body }}</div>
              } @else {
                <div class="flex" [class.justify-end]="m.author === 'user'">
                  <div
                    class="max-w-[80%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words"
                    [class]="m.author === 'user' ? 'bg-indigo-600 text-white rounded-br-md' : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-bl-md shadow-sm'"
                  >
                    {{ m.body }}
                    <div class="text-[10px] mt-0.5 opacity-70 text-right">
                      {{ m.author === 'agent' ? 'Odivon Destek · ' : '' }}{{ m.createdAt | date: 'dd.MM HH:mm' }}
                    </div>
                  </div>
                </div>
              }
            }
          </div>

          <form (ngSubmit)="send()" class="p-2.5 border-t border-slate-200 dark:border-slate-700 flex gap-2 items-end">
            <textarea
              [ngModel]="draft()"
              (ngModelChange)="draft.set($event)"
              name="draft"
              rows="2"
              maxlength="4000"
              (keydown.enter)="onEnter($event)"
              placeholder="Mesajınızı yazın…"
              class="flex-1 resize-none rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm px-3 py-2 outline-none focus:border-indigo-500"
            ></textarea>
            <button
              type="submit"
              [disabled]="sending() || !draft().trim()"
              class="h-10 w-10 shrink-0 rounded-xl bg-indigo-600 text-white flex items-center justify-center disabled:opacity-50 cursor-pointer"
              aria-label="Gönder"
            >
              <mat-icon class="icon-size-5">send</mat-icon>
            </button>
          </form>
          @if (error()) {
            <div class="px-3 pb-2 text-[11px] text-rose-600">{{ error() }}</div>
          }
        </div>
      }

      <button
        type="button"
        (click)="toggle()"
        class="relative h-12 w-12 rounded-full bg-gradient-to-br from-indigo-600 to-purple-600 text-white shadow-lg flex items-center justify-center hover:scale-105 transition-transform cursor-pointer"
        [attr.aria-label]="open() ? 'Canlı desteği kapat' : 'Canlı destek'"
        title="Odivon Canlı Destek"
      >
        <mat-icon>{{ open() ? 'expand_more' : 'support_agent' }}</mat-icon>
        @if (unread() && !open()) {
          <span class="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center">{{ unread() }}</span>
        }
      </button>
    </div>
  `,
})
export class LiveSupportWidget implements OnInit {
  private readonly api = inject(SupportChatApi);
  private readonly live = inject(LiveChannelService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly open = signal(false);
  protected readonly conversation = signal<SupportConversation | null>(null);
  protected readonly messages = signal<SupportMessage[]>([]);
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly unread = computed(() => this.conversation()?.unreadUser ?? 0);

  private liveSub: Subscription | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    // Son görüşme (varsa) ve okunmamış yanıt sayısı: açılışta tek istek.
    this.api.conversations().subscribe({
      next: (list) => {
        const latest = list[0] ?? null;
        if (latest) this.useConversation(latest);
      },
      error: () => undefined,
    });
    this.pollTimer = setInterval(() => {
      if (this.open() && !this.live.connected() && this.conversation()) this.refresh();
    }, FALLBACK_POLL_MS);
    this.destroyRef.onDestroy(() => {
      this.liveSub?.unsubscribe();
      if (this.pollTimer) clearInterval(this.pollTimer);
    });
  }

  protected toggle(): void {
    const next = !this.open();
    this.open.set(next);
    if (!next) return;
    const c = this.conversation();
    if (c) {
      this.api.messages(c.id).subscribe({
        next: (messages) => {
          this.messages.set(messages);
          this.scrollToEnd();
          this.markRead();
        },
      });
    }
  }

  protected onEnter(event: Event): void {
    const e = event as KeyboardEvent;
    if (e.shiftKey) return;
    e.preventDefault();
    this.send();
  }

  protected send(): void {
    const body = this.draft().trim();
    if (!body || this.sending()) return;
    this.sending.set(true);
    this.error.set(null);
    const c = this.conversation();
    const done = () => {
      this.sending.set(false);
      this.draft.set('');
    };
    const fail = (err: unknown) => {
      this.sending.set(false);
      const e = err as { error?: { error?: { message?: string }; message?: string } };
      this.error.set(e?.error?.error?.message || e?.error?.message || 'Mesaj gönderilemedi, tekrar deneyin.');
    };
    if (!c) {
      this.api.start(body).subscribe({
        next: ({ conversation, messages }) => {
          done();
          this.useConversation(conversation);
          this.messages.set(messages);
          this.scrollToEnd();
        },
        error: fail,
      });
      return;
    }
    this.api.send(c.id, body).subscribe({
      next: (message) => {
        done();
        if (c.status === 'closed') this.conversation.set({ ...c, status: 'open' });
        this.append([message]);
      },
      error: fail,
    });
  }

  /** Görüşmeyi kullan ve canlı kanalda yalnızca onun sinyallerini dinle. */
  private useConversation(c: SupportConversation): void {
    const previous = this.conversation()?.id;
    this.conversation.set(c);
    if (previous === c.id && this.liveSub) return;
    this.liveSub?.unsubscribe();
    this.liveSub = this.live.on(`support.chat:${c.id}`).subscribe(() => this.refresh());
  }

  private refresh(): void {
    const c = this.conversation();
    if (!c) return;
    const last = this.messages().at(-1)?.id;
    this.api.messages(c.id, last).subscribe({
      next: (fresh) => {
        if (!fresh.length) return;
        const system = fresh.filter((m) => m.author === 'system').at(-1);
        const status = system ? (system.body.includes('kapatıldı') ? 'closed' : 'open') : c.status;
        if (this.open()) {
          this.append(fresh);
          this.markRead();
          this.conversation.set({ ...c, status });
        } else {
          const replies = fresh.filter((m) => m.author !== 'user').length;
          this.conversation.set({ ...c, status, unreadUser: c.unreadUser + replies });
          this.messages.set([...this.messages(), ...fresh]);
        }
      },
    });
  }

  private markRead(): void {
    const c = this.conversation();
    if (!c || !c.unreadUser) return;
    this.conversation.set({ ...c, unreadUser: 0 });
    this.api.markRead(c.id).subscribe({ error: () => undefined });
  }

  private append(fresh: SupportMessage[]): void {
    const known = new Set(this.messages().map((m) => m.id));
    this.messages.set([...this.messages(), ...fresh.filter((m) => !known.has(m.id))]);
    this.scrollToEnd();
  }

  private scrollToEnd(): void {
    setTimeout(() => {
      const el = this.scroller()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
}
