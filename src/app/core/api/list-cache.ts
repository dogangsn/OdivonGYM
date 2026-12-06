import { BehaviorSubject, Observable, distinctUntilChanged, filter, firstValueFrom, map, of, switchMap } from 'rxjs';
import { ApiClient } from '../http/api-client';
import type { UserProfile } from '../models/user-profile.model';

export interface ListChanges<T> {
  items: T[];
  complete: boolean;
  cursor: string;
}

export interface ListSource<T> {
  all(): Promise<T[]>;
  changes(since: string): Promise<ListChanges<T>>;
}

export interface ListCacheOptions<T> {
  /** The record's id; records without one are skipped. */
  key(item: T): string | undefined;
  /** Order of the published list (default: newest `createdAt` first, like the API). */
  order?: (left: T, right: T) => number;
  /** A screen opened within this time of the last check uses the list as it is. */
  deltaAfterMs?: number;
  /** Even with no missed change the list is reloaded whole once in this time. */
  fullAfterMs?: number;
  /** For the console warning when a load fails. */
  label?: string;
}

/** Default: a screen opened 5 s after the last check asks for changes (about one read). */
export const LIST_DELTA_AFTER_MS = 5_000;
/** Kaçan bir değişiklik olsa bile liste en geç bu sürede bir kez baştan yüklenir. */
export const LIST_FULL_AFTER_MS = 6 * 60 * 60_000;
const EPOCH = '1970-01-01T00:00:00.000Z';

export function newestCreatedFirst<T>(left: T, right: T): number {
  const l = left as { createdAt?: unknown; id?: unknown };
  const r = right as { createdAt?: unknown; id?: unknown };
  return String(r.createdAt ?? '').localeCompare(String(l.createdAt ?? '')) || String(r.id ?? '').localeCompare(String(l.id ?? ''));
}

/**
 * Bir listenin panelin bütün ekranları için tek kopyası (Firestore okumasını azaltmak için).
 *
 * Eskiden her ekran açılışında liste baştan okunuyordu (ör. 46 ürün = 46 okuma, 265 muhasebe kaydı
 * = 265 okuma). Şimdi:
 * - liste sekme başına bir kez yüklenir;
 * - sonra yalnızca değişen kayıtlar istenir (`…/changes`, değişiklik yoksa yaklaşık 1 okuma);
 * - silinen kayıt `deletedAt` ile gelir ve listeden çıkarılır.
 *
 * Liste yalnızca bellekte tutulur (tarayıcı deposuna yazılmaz).
 */
export class ListCache<T> {
  readonly items$ = new BehaviorSubject<T[] | null>(null);
  private readonly byId = new Map<string, T>();
  private loaded = false;
  private cursor = EPOCH;
  private fullAt = 0;
  private checkedAt = 0;
  private inflight: Promise<void> | null = null;
  private readonly deltaAfterMs: number;
  private readonly fullAfterMs: number;

  constructor(
    private readonly source: ListSource<T>,
    private readonly options: ListCacheOptions<T>,
    protected readonly now: () => number = () => Date.now(),
  ) {
    this.deltaAfterMs = options.deltaAfterMs ?? LIST_DELTA_AFTER_MS;
    this.fullAfterMs = options.fullAfterMs ?? LIST_FULL_AFTER_MS;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  /**
   * Listeyi tazeler: hiç yüklenmediyse ya da süresi dolduysa baştan, yoksa yalnızca değişenler.
   * `force` (kendi kaydımızdan sonra) bekleme süresini atlar. Aynı anda gelen istekler tek isteğe iner.
   */
  sync(force = false): Promise<void> {
    if (this.inflight) return force ? this.inflight.then(() => this.sync(true)) : this.inflight;
    const now = this.now();
    let work: () => Promise<void>;
    if (!this.loaded || now - this.fullAt >= this.fullAfterMs) work = () => this.loadAll();
    else if (force || now - this.checkedAt >= this.deltaAfterMs) work = () => this.loadChanges();
    else return Promise.resolve();
    this.inflight = work().finally(() => (this.inflight = null));
    return this.inflight;
  }

  /** After our own write: changes at once, but only if some screen already loaded the list. */
  refresh(): Promise<void> {
    return this.loaded ? this.sync(true) : Promise.resolve();
  }

  reset(): void {
    this.byId.clear();
    this.loaded = false;
    this.cursor = EPOCH;
    this.fullAt = 0;
    this.checkedAt = 0;
    this.items$.next(null);
  }

  private async loadAll(): Promise<void> {
    try {
      const items = await this.source.all();
      this.byId.clear();
      for (const item of items) {
        const id = this.options.key(item);
        if (id && !isRemoved(item)) this.byId.set(id, item);
      }
      this.cursor = latestUpdate(items, EPOCH);
      this.loaded = true;
      this.fullAt = this.checkedAt = this.now();
      this.publish();
    } catch (error) {
      console.warn(`OdivonGYM: ${this.options.label ?? 'Liste'} yüklenemedi (yeniden denenebilir):`, error);
      // Ekranlar boş listeyle açılır; bir sonraki istek yeniden dener.
      if (!this.loaded) this.items$.next([]);
    }
  }

  private async loadChanges(): Promise<void> {
    let answer: ListChanges<T>;
    try {
      answer = await this.source.changes(this.cursor);
    } catch (error) {
      console.warn(`OdivonGYM: ${this.options.label ?? 'Liste'} değişiklikleri alınamadı:`, error);
      return;
    }
    if (!answer.complete) return this.loadAll();
    this.checkedAt = this.now();
    if (answer.cursor) this.cursor = answer.cursor;
    if (!answer.items.length) return;
    for (const item of answer.items) {
      const id = this.options.key(item);
      if (!id) continue;
      if (isRemoved(item)) this.byId.delete(id);
      else this.byId.set(id, item);
    }
    this.publish();
  }

  private publish(): void {
    this.items$.next([...this.byId.values()].sort(this.options.order ?? newestCreatedFirst));
  }
}

function isRemoved(item: unknown): boolean {
  return Boolean((item as { deletedAt?: string | null }).deletedAt);
}

function latestUpdate(items: unknown[], fallback: string): string {
  return items.reduce<string>((latest, item) => {
    // Only ISO strings: an old record's Firestore Timestamp ("[object Object]") would become a
    // cursor the API rejects, and the list would stop picking up changes (edits not showing).
    const raw = (item as { updatedAt?: unknown }).updatedAt;
    const updatedAt = typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? raw : '';
    return updatedAt > latest ? updatedAt : latest;
  }, fallback);
}

/** One `ListCache` per gym: switching to another gym (tenant) drops the old list. */
export class TenantListCache<T> {
  private tenantId: string | null = null;

  constructor(readonly cache: ListCache<T>) {}

  use(tenantId: string): ListCache<T> {
    if (this.tenantId !== tenantId) {
      this.tenantId = tenantId;
      this.cache.reset();
    }
    return this.cache;
  }

  /** The list of the signed-in gym (null when signed out). */
  current(tenantId: string | null | undefined): ListCache<T> | null {
    return tenantId ? this.use(tenantId) : null;
  }

  /**
   * The list for screens: refreshed (changes only) when a screen subscribes, then every update.
   * Signed out: an empty list.
   */
  watch(profile$: Observable<UserProfile | null | undefined>): Observable<T[]> {
    return profile$.pipe(
      map((profile) => profile?.tenantId ?? null),
      distinctUntilChanged(),
      switchMap((tenantId) => {
        if (!tenantId) return of([] as T[]);
        const cache = this.use(tenantId);
        void cache.sync();
        return cache.items$.pipe(filter((items): items is T[] => items !== null));
      }),
    );
  }
}

/** `GET <path>/changes?since=`: the records written since the cursor (deleted ones included). */
export function fetchChanges<T>(api: ApiClient, path: string, since: string): Promise<ListChanges<T>> {
  return firstValueFrom(
    api.get<ListChanges<T>>(path, { since }).pipe(
      map((r) => ({
        items: Array.isArray(r.data?.items) ? r.data.items : [],
        complete: r.data?.complete === true,
        cursor: String(r.data?.cursor ?? since),
      })),
    ),
  );
}
