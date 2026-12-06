import { EMPTY, Observable, expand, map, reduce } from 'rxjs';
import { ApiClient, QueryParams } from '../http/api-client';
import { nextCursorOf, unwrapList } from './unwrap';

/** Safety stop for the page loop: 100 pages x 100 = 10,000 records. */
export const MAX_LIST_PAGES = 100;

/**
 * Every record of a list endpoint: the API returns at most 100 per page, so `nextCursor` is
 * followed until it ends. Screens search, count and sum on this list in the browser, so a single
 * page would hide every record after the first 100 (a search would not find them).
 *
 * The API reads only each page's records (ordered by `createdAt`), so all pages together cost about
 * one read per record, the same as the single page used to cost.
 */
export function allPages<T>(api: ApiClient, path: string, query: QueryParams = {}): Observable<T[]> {
  const seen = new Set<string>();
  const page = (cursor?: string) =>
    api
      .get<T[]>(path, { limit: 100, ...query, cursor })
      .pipe(map((r) => ({ items: unwrapList<T>(r.data), nextCursor: nextCursorOf(r) })));
  return page().pipe(
    expand((result, index) => {
      const next = result.nextCursor;
      if (!next || seen.has(next)) return EMPTY;
      if (index + 1 >= MAX_LIST_PAGES) {
        console.warn(`OdivonGYM: ${path} listesi ${MAX_LIST_PAGES * 100} kayıtta kesildi.`);
        return EMPTY;
      }
      seen.add(next);
      return page(next);
    }),
    reduce((all, result) => all.concat(result.items), [] as T[]),
  );
}
