import { firstValueFrom, of } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { MAX_LIST_PAGES, allPages } from './all-pages';

function fakeApi(total: number, endless = false) {
  const calls: Record<string, unknown>[] = [];
  const api = {
    get: (_path: string, query: Record<string, unknown>) => {
      calls.push(query);
      const start = query['cursor'] ? Number(query['cursor']) : 0;
      const items = Array.from({ length: Math.min(100, Math.max(total - start, 0)) }, (_, i) => ({ id: `r${start + i}` }));
      const next = endless || start + 100 < total ? String(start + 100) : null;
      return of({ success: true, data: items, meta: { requestId: 'x', limit: 100, nextCursor: next } });
    },
  } as unknown as ApiClient;
  return { api, calls };
}

describe('allPages', () => {
  it('follows nextCursor so records after the first 100 are in the list (265 accounting entries)', async () => {
    const { api, calls } = fakeApi(265);
    const items = await firstValueFrom(allPages<{ id: string }>(api, '/gym/accounting', { status: 'open' }));
    expect(items.length).toBe(265);
    expect(items[264].id).toBe('r264');
    expect(calls.length).toBe(3);
    expect(calls[0]).toEqual(jasmine.objectContaining({ limit: 100, status: 'open' }));
  });

  it('stops at the safety limit', async () => {
    const { api, calls } = fakeApi(0, true);
    spyOn(console, 'warn');
    await firstValueFrom(allPages(api, '/gym/x'));
    expect(calls.length).toBe(MAX_LIST_PAGES);
    expect(console.warn).toHaveBeenCalled();
  });
});
