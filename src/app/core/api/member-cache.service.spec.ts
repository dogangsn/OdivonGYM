import { UserProfile } from '../models/user-profile.model';
import { MEMBER_DELTA_AFTER_MS, MEMBER_FULL_AFTER_MS, MemberCache, MemberChanges, MemberSource } from './member-cache.service';

function member(uid: string, extra: Partial<UserProfile> & { deletedAt?: string | null } = {}): UserProfile {
  return {
    uid,
    displayName: `Üye ${uid}`,
    email: `${uid}@ornek.com`,
    createdAt: `2026-12-0${uid.length}T00:00:00.000Z`,
    updatedAt: '2026-12-01T00:00:00.000Z',
    membershipStatus: 'active',
    ...extra,
  } as UserProfile;
}

class FakeSource implements MemberSource {
  allCalls = 0;
  sinces: string[] = [];
  members: UserProfile[] = [];
  nextChanges: MemberChanges = { items: [], complete: true, cursor: '' };
  failAll = false;

  async all(): Promise<UserProfile[]> {
    this.allCalls++;
    if (this.failAll) throw new Error('offline');
    return this.members;
  }

  async changes(since: string): Promise<MemberChanges> {
    this.sinces.push(since);
    return { ...this.nextChanges, cursor: this.nextChanges.cursor || since };
  }
}

describe('MemberCache', () => {
  let now: number;
  let source: FakeSource;
  let cache: MemberCache;

  beforeEach(() => {
    now = Date.parse('2026-12-05T10:00:00.000Z');
    source = new FakeSource();
    source.members = [member('a', { updatedAt: '2026-12-03T00:00:00.000Z' }), member('bb', { updatedAt: '2026-12-04T00:00:00.000Z' })];
    cache = new MemberCache(source, () => now);
  });

  it('loads the list once and shares it between screens', async () => {
    await Promise.all([cache.sync(), cache.sync(), cache.sync()]);
    await cache.sync();
    expect(source.allCalls).toBe(1);
    expect(source.sinces).toEqual([]);
    // Newest first, like the API list.
    expect(cache.members$.value?.map((m) => m.uid)).toEqual(['bb', 'a']);
  });

  it('after a while asks only for changes, from the newest updatedAt it has seen', async () => {
    await cache.sync();
    now += MEMBER_DELTA_AFTER_MS;
    source.nextChanges = {
      items: [member('a', { displayName: 'Yeni Ad', updatedAt: '2026-12-05T09:59:00.000Z' }), member('bb', { deletedAt: '2026-12-05T09:59:30.000Z' }), member('ccc')],
      complete: true,
      cursor: '2026-12-05T09:59:30.000Z',
    };
    await cache.sync();

    expect(source.allCalls).toBe(1);
    expect(source.sinces).toEqual(['2026-12-04T00:00:00.000Z']);
    expect(cache.members$.value?.map((m) => m.uid)).toEqual(['ccc', 'a']);
    expect(cache.members$.value?.find((m) => m.uid === 'a')?.displayName).toBe('Yeni Ad');

    now += MEMBER_DELTA_AFTER_MS;
    source.nextChanges = { items: [], complete: true, cursor: '' };
    await cache.sync();
    expect(source.sinces[1]).toBe('2026-12-05T09:59:30.000Z');
  });

  it('checks for changes at once after our own write (force)', async () => {
    await cache.sync();
    await cache.sync(true);
    expect(source.sinces.length).toBe(1);
  });

  it('reloads everything when too much changed or the list is old', async () => {
    await cache.sync();
    now += MEMBER_DELTA_AFTER_MS;
    source.nextChanges = { items: [], complete: false, cursor: '' };
    await cache.sync();
    expect(source.allCalls).toBe(2);

    now += MEMBER_FULL_AFTER_MS;
    await cache.sync();
    expect(source.allCalls).toBe(3);
  });

  it('shows an empty list when the first load fails and retries on the next screen', async () => {
    source.failAll = true;
    spyOn(console, 'warn');
    await cache.sync();
    expect(cache.members$.value).toEqual([]);
    expect(cache.isLoaded).toBeFalse();

    source.failAll = false;
    await cache.sync();
    expect(cache.members$.value?.length).toBe(2);
  });

  it('searches like the API: text, status (active_or_trial), archived, limit', async () => {
    source.members = [
      member('a', { displayName: 'İsmail Kaya', phone: '5551112233', membershipStatus: 'active' }),
      member('bb', { displayName: 'Ayşe Demir', rfidCardNumber: 'C-77', membershipStatus: 'trial' }),
      member('ccc', { displayName: 'Ali Veli', membershipStatus: 'active', membershipEndsAt: '2026-12-01T00:00:00.000Z' }),
      member('dddd', { displayName: 'Arşiv Üye', membershipStatus: 'active', isArchived: true }),
    ];
    await cache.sync();

    expect(cache.search('ismail').map((m) => m.uid)).toEqual(['a']);
    expect(cache.search('c-77').map((m) => m.uid)).toEqual(['bb']);
    expect(cache.search('', { status: 'active_or_trial' }).map((m) => m.uid).sort()).toEqual(['a', 'bb']);
    expect(cache.search('', { archived: true }).map((m) => m.uid)).toEqual(['dddd']);
    expect(cache.search('', { limit: 2 }).length).toBe(2);
  });

  it('forgets the list on reset (another gym)', async () => {
    await cache.sync();
    cache.reset();
    expect(cache.members$.value).toBeNull();
    await cache.sync();
    expect(source.allCalls).toBe(2);
  });
});
