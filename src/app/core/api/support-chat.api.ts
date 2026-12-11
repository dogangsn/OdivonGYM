import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { ApiClient } from '../http/api-client';

/** Canlı destek (MainAPI support/chat): tüm Odivon ürünlerinin ortak destek sohbeti. */
export type SupportAuthor = 'user' | 'agent' | 'system';

export interface SupportConversation {
  id: string;
  product: string | null;
  status: 'open' | 'closed';
  unreadUser: number;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  lastAuthor: SupportAuthor | null;
  createdAt: string;
}

export interface SupportMessage {
  id: string;
  conversationId: string;
  author: SupportAuthor;
  authorName: string | null;
  body: string;
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class SupportChatApi {
  private readonly api = inject(ApiClient);

  conversations() {
    return this.api
      .get<SupportConversation[]>('/support/chat/conversations', undefined, { skipLoading: true })
      .pipe(map((r) => r.data));
  }

  start(message: string) {
    return this.api
      .post<{ conversation: SupportConversation; messages: SupportMessage[] }>(
        '/support/chat/conversations',
        { message, product: 'gym' },
        { skipLoading: true },
      )
      .pipe(map((r) => r.data));
  }

  messages(id: string, after?: string) {
    return this.api
      .get<SupportMessage[]>(
        `/support/chat/conversations/${encodeURIComponent(id)}/messages`,
        after ? { after } : undefined,
        { skipLoading: true },
      )
      .pipe(map((r) => r.data));
  }

  send(id: string, body: string) {
    return this.api
      .post<SupportMessage>(`/support/chat/conversations/${encodeURIComponent(id)}/messages`, { body }, { skipLoading: true })
      .pipe(map((r) => r.data));
  }

  markRead(id: string) {
    return this.api
      .post<{ ok: true }>(`/support/chat/conversations/${encodeURIComponent(id)}/read`, {}, { skipLoading: true })
      .pipe(map((r) => r.data));
  }
}
