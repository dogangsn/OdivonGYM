import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { Campaign } from '../models/campaign.model';
import { allPages } from './all-pages';

@Injectable({ providedIn: 'root' })
export class CampaignsApi {
  private readonly api = inject(ApiClient);

  list() {
    return allPages<Campaign>(this.api, '/gym/campaigns');
  }

  create(body: unknown) {
    return this.api.post<Campaign>('/gym/campaigns', body).pipe(map((r) => r.data));
  }

  update(id: string, body: unknown) {
    return this.api.patch<Campaign>(`/gym/campaigns/${id}`, body).pipe(map((r) => r.data));
  }

  remove(id: string) {
    return this.api.delete<{ id: string }>(`/gym/campaigns/${id}`).pipe(map((r) => r.data));
  }

  broadcast(body: unknown) {
    return this.api.post<Campaign>('/gym/campaigns/broadcast', body).pipe(map((r) => r.data));
  }
}
