import { BehaviorSubject, firstValueFrom, skip } from 'rxjs';
import { UserProfile } from '../models/user-profile.model';
import { LIST_DELTA_AFTER_MS, ListCache, ListChanges, TenantListCache } from './list-cache';

interface Product {
  id: string;
  name: string;
  stock: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

const product = (id: string, extra: Partial<Product> = {}): Product => ({
  id,
  name: id,
  stock: 5,
  createdAt: `2026-12-0${id.length}T00:00:00.000Z`,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

describe('ListCache (products, sales, accounting)', () => {
  let now: number;
  let allCalls: number;
  let sinces: string[];
  let next: ListChanges<Product>;
  let cache: ListCache<Product>;

  beforeEach(() => {
    now = Date.parse('2026-12-05T10:00:00.000Z');
    allCalls = 0;
    sinces = [];
    next = { items: [], complete: true, cursor: '' };
    cache = new ListCache<Product>(
      {
        all: async () => {
          allCalls++;
          return [product('a'), product('bb')];
        },
        changes: async (since) => {
          sinces.push(since);
          return { ...next, cursor: next.cursor || since };
        },
      },
      { key: (p) => p.id },
      () => now,
    );
  });

  it('after a sale fetches only the changed product (new stock), not the whole list', async () => {
    await cache.sync();
    next = { items: [product('a', { stock: 4, updatedAt: '2026-12-05T10:00:01.000Z' })], complete: true, cursor: '2026-12-05T10:00:01.000Z' };
    await cache.refresh();
    expect(allCalls).toBe(1);
    expect(sinces.length).toBe(1);
    expect(cache.items$.value?.find((p) => p.id === 'a')?.stock).toBe(4);
  });

  it('a screen opened shortly after the last check uses the list as it is; later it asks for changes', async () => {
    await cache.sync();
    await cache.sync();
    expect(sinces.length).toBe(0);
    now += LIST_DELTA_AFTER_MS;
    next = { items: [product('bb', { deletedAt: '2026-12-05T10:00:04.000Z' })], complete: true, cursor: '2026-12-05T10:00:04.000Z' };
    await cache.sync();
    expect(sinces.length).toBe(1);
    expect(cache.items$.value?.map((p) => p.id)).toEqual(['a']);
  });

  it('refresh does nothing while no screen loaded the list', async () => {
    await cache.refresh();
    expect(allCalls).toBe(0);
    expect(sinces.length).toBe(0);
  });

  it('TenantListCache: screens share the list; another gym starts over', async () => {
    const tenants = new TenantListCache(cache);
    const profile$ = new BehaviorSubject<UserProfile | null>({ tenantId: 't1' } as UserProfile);
    const first = await firstValueFrom(tenants.watch(profile$));
    const second = await firstValueFrom(tenants.watch(profile$));
    expect(first.length).toBe(2);
    expect(second.length).toBe(2);
    expect(allCalls).toBe(1);

    const afterSwitch = firstValueFrom(tenants.watch(profile$).pipe(skip(1)));
    profile$.next({ tenantId: 't2' } as UserProfile);
    await afterSwitch;
    expect(allCalls).toBe(2);
  });
});
