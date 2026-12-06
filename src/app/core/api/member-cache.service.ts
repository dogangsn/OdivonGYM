import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { UserProfile } from '../models/user-profile.model';
import { memberMatches } from '../search/search-text';
import { GymApi, newestFirst } from './gym.api';
import { ListCache, ListChanges, ListSource } from './list-cache';

export type MemberChanges = ListChanges<UserProfile>;
export type MemberSource = ListSource<UserProfile>;

export interface MemberSearchOptions {
  status?: string;
  archived?: boolean;
  limit?: number;
}

/** Bir ekrana girerken listeye bu kadar süre güvenilir; sonra yalnızca değişenler sorulur. */
export const MEMBER_DELTA_AFTER_MS = 30_000;
/** Kaçan bir değişiklik olsa bile liste en geç bu sürede bir kez baştan yüklenir. */
export const MEMBER_FULL_AFTER_MS = 6 * 60 * 60_000;

/**
 * Salonun üye listesi, panelin bütün ekranları için tek kopya (bkz. ListCache).
 * 257 üye eskiden her ekran açılışında 257 okumaydı; şimdi sekme başına bir kez, sonra yalnızca
 * değişenler. Arama bu liste üzerinde tarayıcıda yapılır (sunucuda tam tarama yok).
 */
export class MemberCache extends ListCache<UserProfile> {
  readonly members$ = this.items$;

  constructor(source: MemberSource, now: () => number = () => Date.now()) {
    super(
      source,
      {
        key: (member) => member.uid,
        order: newestFirst,
        deltaAfterMs: MEMBER_DELTA_AFTER_MS,
        fullAfterMs: MEMBER_FULL_AFTER_MS,
        label: 'Üyeler',
      },
      now,
    );
  }

  /** Sunucudaki `/gym/members?status=&archived=` süzgeci; metin araması panelin ortak kuralıyla (search-text.ts). */
  search(q: string, options: MemberSearchOptions = {}): UserProfile[] {
    const now = this.now();
    const found = (this.items$.value ?? []).filter((item) => {
      if (options.status) {
        if (options.status === 'active_or_trial') {
          if (item.isArchived) return false;
          if (item.membershipStatus !== 'active' && item.membershipStatus !== 'trial') return false;
          if (item.membershipEndsAt && new Date(item.membershipEndsAt).getTime() <= now) return false;
        } else if (item.membershipStatus !== options.status) {
          return false;
        }
      }
      if (typeof options.archived === 'boolean' && Boolean(item.isArchived) !== options.archived) return false;
      return memberMatches(q, item);
    });
    return options.limit ? found.slice(0, options.limit) : found;
  }
}

/** Panelin tek üye listesi; salon (tenant) değişince sıfırlanır. */
@Injectable({ providedIn: 'root' })
export class MemberCacheService {
  private readonly api = inject(GymApi);
  private readonly auth = inject(AuthService);
  private tenantId: string | null = null;
  readonly cache = new MemberCache({
    all: () => firstValueFrom(this.api.listAllMembers()),
    changes: (since) => firstValueFrom(this.api.memberChanges(since)),
  });

  /** Listeyi verilen salona bağlar (başka salona geçildiyse eski listeyi atar). */
  useTenant(tenantId: string): MemberCache {
    if (this.tenantId !== tenantId) {
      this.tenantId = tenantId;
      this.cache.reset();
    }
    return this.cache;
  }

  /** Oturumdaki salonun listesi; giriş yapılmamışsa null. */
  current(): MemberCache | null {
    const tenantId = this.auth.profile()?.tenantId;
    return tenantId ? this.useTenant(tenantId) : null;
  }
}
