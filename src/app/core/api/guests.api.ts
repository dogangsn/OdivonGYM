import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { GuestMember } from '../models/guest-member.model';
import { allPages } from './all-pages';

@Injectable({ providedIn: 'root' })
export class GuestsApi {
  private readonly api = inject(ApiClient);

  list() {
    return allPages<GuestMember>(this.api, '/gym/guest-members');
  }

  create(body: unknown) {
    return this.api.post<GuestMember>('/gym/guest-members', body).pipe(map((r) => r.data));
  }

  update(id: string, body: unknown) {
    return this.api.patch<GuestMember>(`/gym/guest-members/${id}`, body).pipe(map((r) => r.data));
  }

  remove(id: string) {
    return this.api.delete<{ id: string }>(`/gym/guest-members/${id}`).pipe(map((r) => r.data));
  }
}
