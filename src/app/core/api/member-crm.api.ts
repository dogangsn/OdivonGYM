import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { ApiClient } from '../http/api-client';

export type MemberCrmChannel = 'email' | 'sms' | 'whatsapp' | 'phone' | 'in_app';

/** Üye CRM sekmesindeki tek satır: e-posta, SMS, WhatsApp/telefon teması ya da otomatik hatırlatma. */
export interface MemberCrmEntry {
  id: string;
  at: string;
  channel: MemberCrmChannel;
  kind: 'welcome' | 'contact' | 'reminder';
  /** Hatırlatma türü (membership_expiring, debt_overdue, inactive_member, birthday…). */
  type: string | null;
  to: string | null;
  subject: string | null;
  body: string | null;
  status: 'sent' | 'failed' | 'opened' | 'skipped';
  error: string | null;
  trigger: 'signup' | 'manual' | 'system';
  passwordReset: boolean;
  withCredentials: boolean;
  actorEmail: string | null;
  resendable: boolean;
}

export interface WelcomeResult {
  status: 'sent' | 'failed' | 'skipped';
  reason: string | null;
  passwordReset: boolean;
  entry: MemberCrmEntry | null;
}

@Injectable({ providedIn: 'root' })
export class MemberCrmApi {
  private readonly api = inject(ApiClient);

  timeline(memberId: string) {
    return this.api
      .get<{ items: MemberCrmEntry[]; smsLive: boolean }>(`/gym/members/${memberId}/crm`)
      .pipe(map((r) => ({ items: r.data?.items ?? [], smsLive: r.data?.smsLive === true })));
  }

  /** `resetPassword`: yeni geçici şifre oluşturulur, maile eklenir; eski şifre çalışmaz. */
  resendWelcome(memberId: string, resetPassword: boolean) {
    return this.api
      .post<WelcomeResult>(`/gym/members/${memberId}/welcome-email`, { resetPassword })
      .pipe(map((r) => r.data as WelcomeResult));
  }

  /** WhatsApp / Ara butonuna basıldığını CRM geçmişine yazar. */
  logContact(memberId: string, channel: 'whatsapp' | 'phone') {
    return this.api.post<{ entry: MemberCrmEntry }>(`/gym/members/${memberId}/contacts`, { channel }, { skipLoading: true });
  }
}
