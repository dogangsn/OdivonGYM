import { Injector } from '@angular/core';
import { firstValueFrom, of } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { GymApi } from './gym.api';

describe('GymApi.listAllMembers', () => {
  function member(i: number) {
    return { uid: `m${String(i).padStart(4, '0')}`, displayName: `Üye ${i}`, createdAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z` };
  }

  function apiWith(total: number, pageSize = 100) {
    const all = Array.from({ length: total }, (_, i) => member(i));
    const get = jasmine.createSpy('get').and.callFake((_path: string, query: { cursor?: string }) => {
      const start = query.cursor ? Number(query.cursor) : 0;
      const items = all.slice(start, start + pageSize);
      const next = start + pageSize < total ? String(start + pageSize) : null;
      return of({ success: true, data: items, meta: { requestId: 'r', limit: 100, nextCursor: next } });
    });
    const injector = Injector.create({ providers: [{ provide: ApiClient, useValue: { get } }, { provide: GymApi }] });
    return { api: injector.get(GymApi), get };
  }

  it('follows nextCursor past the first 100 members', async () => {
    const { api, get } = apiWith(257);
    const members = await firstValueFrom(api.listAllMembers());
    expect(members.length).toBe(257);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('sorts newest first', async () => {
    const { api } = apiWith(5);
    const members = await firstValueFrom(api.listAllMembers());
    const dates = members.map((m) => m.createdAt);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it('stops when the server repeats a cursor', async () => {
    const get = jasmine
      .createSpy('get')
      .and.returnValue(of({ success: true, data: [member(1)], meta: { requestId: 'r', nextCursor: 'same' } }));
    const injector = Injector.create({ providers: [{ provide: ApiClient, useValue: { get } }, { provide: GymApi }] });
    const members = await firstValueFrom(injector.get(GymApi).listAllMembers());
    expect(members.length).toBe(1);
    expect(get).toHaveBeenCalledTimes(2);
  });
});
