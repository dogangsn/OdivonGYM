import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { ShopProduct, ShopSale } from '../models/shop-product.model';
import { StockCategoryItem, ensureCategoryKey, sortStockCategories } from '../models/stock-category.model';
import { allPages } from './all-pages';
import { fetchChanges } from './list-cache';

@Injectable({ providedIn: 'root' })
export class ShopApi {
  private readonly api = inject(ApiClient);

  listCategories() {
    return allPages<StockCategoryItem>(this.api, '/gym/shop/categories')
      .pipe(
        map((items) =>
          sortStockCategories(items).map((c, idx) => ({
            ...c,
            key: ensureCategoryKey(c, idx),
          })),
        ),
      );
  }

  createCategory(body: unknown) {
    return this.api.post<StockCategoryItem>('/gym/shop/categories', body).pipe(map((r) => r.data));
  }

  updateCategory(id: string, body: unknown) {
    return this.api.patch<StockCategoryItem>(`/gym/shop/categories/${id}`, body).pipe(map((r) => r.data));
  }

  removeCategory(id: string) {
    return this.api.delete<{ id: string }>(`/gym/shop/categories/${id}`).pipe(map((r) => r.data));
  }

  listProducts() {
    return allPages<ShopProduct>(this.api, '/gym/shop/products');
  }

  /** Products written since the cursor (stock changes and deletions included). */
  productChanges(since: string) {
    return fetchChanges<ShopProduct>(this.api, '/gym/shop/products/changes', since);
  }

  createProduct(body: unknown) {
    return this.api.post<ShopProduct>('/gym/shop/products', body).pipe(map((r) => r.data));
  }

  updateProduct(id: string, body: unknown) {
    return this.api.patch<ShopProduct>(`/gym/shop/products/${id}`, body).pipe(map((r) => r.data));
  }

  removeProduct(id: string) {
    return this.api.delete<{ id: string }>(`/gym/shop/products/${id}`).pipe(map((r) => r.data));
  }

  listSales() {
    return allPages<ShopSale>(this.api, '/gym/shop/sales');
  }

  saleChanges(since: string) {
    return fetchChanges<ShopSale>(this.api, '/gym/shop/sales/changes', since);
  }

  checkout(body: unknown) {
    return this.api.post('/gym/shop/checkout', body).pipe(map((r) => r.data));
  }

  refund(id: string) {
    return this.api.post<ShopSale>(`/gym/shop/sales/${id}/refund`, {}).pipe(map((r) => r.data));
  }

  removeSale(id: string) {
    return this.api.delete<{ id: string }>(`/gym/shop/sales/${id}`).pipe(map((r) => r.data));
  }
}
