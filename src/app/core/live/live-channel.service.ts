import { Injectable, inject, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Observable, Subject, filter, firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiClient } from '../http/api-client';

/** MainApi canlı kanal mesajı: yalnızca "değişti" sinyali; veri her zaman REST ile yeniden okunur. */
export interface LiveMessage {
  topic: string;
  data: Record<string, unknown> | null;
  at: string;
}

/** Bağlantı koparsa yeniden deneme aralığı (artarak, en çok bu kadar). */
const MAX_RETRY_MS = 60_000;
/** Canlı kanal bu ortamda kapalıysa (yerel API, 503) bu süre sonra yeniden sorulur. */
const UNAVAILABLE_RETRY_MS = 10 * 60_000;
const PING_MS = 45_000;

/**
 * MainApi'nin kiracı başına canlı kanalı (Faz 3.1, Durable Object + WebSocket). Ekranlar ilgilendikleri
 * konuya `on('gym.access')` ile abone olur; tek soket tüm konuları taşır. Soket açık değilken
 * (`connected` false) ekranlar eski yoklama aralığına döner, açıkken yalnızca seyrek yedek yoklama yapar.
 */
@Injectable({ providedIn: 'root' })
export class LiveChannelService {
  private readonly api = inject(ApiClient);
  readonly connected = signal(false);
  readonly connected$ = toObservable(this.connected);

  private readonly messages$ = new Subject<LiveMessage>();
  private readonly wanted = new Map<string, number>();
  private socket: WebSocket | null = null;
  private socketTopics = '';
  private retryMs = 1_000;
  private unavailableUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;

  /** Konudaki sinyaller. İlk abone soketi açar (veya konuyu ekleyip yeniden bağlanır), son abone kapatır. */
  on(topic: string): Observable<LiveMessage> {
    return new Observable<LiveMessage>((subscriber) => {
      this.wanted.set(topic, (this.wanted.get(topic) ?? 0) + 1);
      this.schedule(0);
      const subscription = this.messages$.pipe(filter((message) => message.topic === topic)).subscribe(subscriber);
      return () => {
        subscription.unsubscribe();
        const left = (this.wanted.get(topic) ?? 1) - 1;
        if (left > 0) this.wanted.set(topic, left);
        else this.wanted.delete(topic);
        this.schedule(0);
      };
    });
  }

  private schedule(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.sync();
    }, delayMs);
  }

  /** Soketi istenen konu kümesine getirir: gerekirse kapatır, yeni biletle açar. */
  private async sync(): Promise<void> {
    const topics = [...this.wanted.keys()].sort();
    const key = topics.join(',');
    if (this.socket && key === this.socketTopics) return;
    this.close();
    if (!topics.length || typeof WebSocket === 'undefined') return;
    const wait = this.unavailableUntil - Date.now();
    if (wait > 0) {
      this.schedule(wait);
      return;
    }
    try {
      const response = await firstValueFrom(
        this.api.post<{ path: string }>('/live/ticket', { topics }, { skipLoading: true }),
      );
      // Bilet beklerken konu kümesi değiştiyse bu bilet kullanılmaz; yeni sync zaten planlandı.
      if ([...this.wanted.keys()].sort().join(',') !== key || this.timer) return;
      this.open(socketUrl(response.data.path), key);
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      if (status === 503 || status === 403 || status === 404) {
        this.unavailableUntil = Date.now() + UNAVAILABLE_RETRY_MS;
        this.schedule(UNAVAILABLE_RETRY_MS);
      } else {
        this.retryLater();
      }
    }
  }

  private open(url: string, key: string): void {
    const socket = new WebSocket(url);
    this.socket = socket;
    this.socketTopics = key;
    socket.onmessage = (event) => {
      if (typeof event.data !== 'string' || event.data === 'pong') return;
      let message: LiveMessage;
      try {
        message = JSON.parse(event.data) as LiveMessage;
      } catch {
        return;
      }
      if (message.topic === 'hello') {
        this.retryMs = 1_000;
        this.connected.set(true);
        return;
      }
      this.messages$.next(message);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.socketTopics = '';
      this.stopPing();
      this.connected.set(false);
      if (this.wanted.size) this.retryLater();
    };
    this.ping = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send('ping');
    }, PING_MS);
  }

  private retryLater(): void {
    const delay = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
    this.schedule(delay);
  }

  private close(): void {
    const socket = this.socket;
    this.socket = null;
    this.socketTopics = '';
    this.stopPing();
    if (this.connected()) this.connected.set(false);
    if (socket && socket.readyState <= WebSocket.OPEN) socket.close(1000, 'topics changed');
  }

  private stopPing(): void {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
  }
}

/** API `/api/v1/live/socket?ticket=…` döner; geliştirmede apiBaseUrl göreli olabilir (proxy). */
function socketUrl(path: string): string {
  const base = new URL(environment.apiBaseUrl, window.location.origin);
  const url = new URL(path, base.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}
