import { Injectable, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Observable, Subject, catchError, firstValueFrom, of } from 'rxjs';
import { ListCache, TenantListCache } from '../../core/api/list-cache';
import { ShopApi } from '../../core/api/shop.api';
import { tenantReload } from '../../core/api/unwrap';
import { AuthService } from '../../core/auth/auth.service';
import {
  CreateShopProductInput,
  CreateShopSaleInput,
  ShopProduct,
  ShopSale,
  UpdateShopProductInput,
} from '../../core/models/shop-product.model';
import { DEFAULT_STOCK_CATEGORIES, StockCategoryItem } from '../../core/models/stock-category.model';
import { UserProfile } from '../../core/models/user-profile.model';

@Injectable({ providedIn: 'root' })
export class AdminShopService {
  private readonly api = inject(ShopApi);
  private readonly auth = inject(AuthService);
  private readonly profile$ = toObservable(this.auth.profile);
  /** Categories only: products and sales are shared lists (one copy for every screen). */
  private readonly reload$ = new Subject<void>();
  private readonly products = new TenantListCache(
    new ListCache<ShopProduct>(
      { all: () => firstValueFrom(this.api.listProducts()), changes: (since) => this.api.productChanges(since) },
      { key: (product) => product.id, label: 'Ürünler' },
    ),
  );
  private readonly sales = new TenantListCache(
    new ListCache<ShopSale>(
      { all: () => firstValueFrom(this.api.listSales()), changes: (since) => this.api.saleChanges(since) },
      { key: (sale) => sale.id, label: 'Satışlar' },
    ),
  );

  watchCategories(): Observable<StockCategoryItem[]> {
    // Bir yükleme hatası akışı bitirmesin (ekran boş kalır, sonraki kayıtta yeniden yüklenir).
    return tenantReload(this.profile$, this.reload$, () =>
      this.api.listCategories().pipe(
        catchError((error) => {
          console.warn('OdivonGYM: Stok kategorileri yüklenemedi:', error);
          return of([] as StockCategoryItem[]);
        }),
      ),
    );
  }

  async createCategory(
    input: Omit<StockCategoryItem, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
  ): Promise<string> {
    const created = await firstValueFrom(this.api.createCategory(input));
    this.reload$.next();
    return created.id ?? '';
  }

  async updateCategory(id: string, input: Partial<StockCategoryItem>): Promise<void> {
    await firstValueFrom(this.api.updateCategory(id, input));
    this.reload$.next();
  }

  async deleteCategory(id: string): Promise<void> {
    await firstValueFrom(this.api.removeCategory(id));
    this.reload$.next();
  }

  async seedDefaultCategoriesIfEmpty(_tenantIdParam?: string): Promise<void> {
    const existing = await firstValueFrom(this.api.listCategories());
    const keys = new Set(existing.map((c) => (c.key || '').trim().toLowerCase()).filter(Boolean));
    const names = new Set(existing.map((c) => (c.name || '').trim().toLowerCase()).filter(Boolean));
    for (const cat of DEFAULT_STOCK_CATEGORIES) {
      if (keys.has(cat.key.toLowerCase()) || names.has(cat.name.toLowerCase())) continue;
      await this.createCategory(cat);
    }
  }

  /**
   * Every screen shares one product list: loaded once per tab, then only the changed products
   * (about one read) when a screen opens or after our own write.
   */
  watchProducts(): Observable<ShopProduct[]> {
    return this.products.watch(this.profile$);
  }

  watchSales(): Observable<ShopSale[]> {
    return this.sales.watch(this.profile$);
  }

  /** After a write: fetch only what changed, for lists some screen has already loaded. */
  private changed(...lists: { current(tenantId: string | null | undefined): { refresh(): Promise<void> } | null }[]): void {
    const tenantId = this.auth.profile()?.tenantId;
    for (const list of lists) void list.current(tenantId)?.refresh();
  }

  async createProduct(input: CreateShopProductInput): Promise<string> {
    const created = await firstValueFrom(this.api.createProduct({ ...input, status: 'active' }));
    this.changed(this.products);
    return created.id;
  }

  async updateProduct(id: string, input: UpdateShopProductInput): Promise<void> {
    await firstValueFrom(this.api.updateProduct(id, input));
    this.changed(this.products);
  }

  async deleteProduct(id: string): Promise<void> {
    await firstValueFrom(this.api.removeProduct(id));
    this.changed(this.products);
  }

  async recordSale(input: CreateShopSaleInput): Promise<string> {
    const created = await firstValueFrom(
      this.api.checkout({
        productId: input.productId,
        productName: input.productName,
        quantity: input.quantity,
        unitPrice: input.unitPrice,
        totalAmount: input.totalAmount,
        paymentMethod: input.paymentMethod,
        userId: input.userId,
        discount: input.discount,
        notes: input.notes,
      }),
    );
    this.changed(this.products, this.sales);
    return (created as ShopSale).id || '';
  }

  async refundSale(sale: ShopSale): Promise<void> {
    await firstValueFrom(this.api.refund(sale.id));
    this.changed(this.products, this.sales);
  }

  async deleteSale(id: string): Promise<void> {
    await firstValueFrom(this.api.removeSale(id));
    this.changed(this.products, this.sales);
  }

  async checkout(input: {
    items: { product: ShopProduct; quantity: number; isPackageIncluded?: boolean }[];
    paymentMethod: 'cash' | 'card' | 'wallet' | 'transfer';
    member?: UserProfile | null;
    discount?: number;
    notes?: string;
  }): Promise<void> {
    await firstValueFrom(
      this.api.checkout({
        userId: input.member?.uid,
        paymentMethod: input.paymentMethod,
        discount: input.discount,
        notes: input.notes,
        items: input.items.map((item) => ({
          productId: item.product.id,
          productName: item.product.name,
          quantity: item.quantity,
          unitPrice: item.product.price,
          isPackageIncluded: item.isPackageIncluded,
        })),
      }),
    );
    this.changed(this.products, this.sales);
  }

  async seedDefaultProducts(): Promise<void> {
    const defaults: CreateShopProductInput[] = [
      { name: 'Optimum Whey Protein (30g Saşe)', sku: 'WHEY-01', price: 85, stock: 50, category: 'protein' },
      { name: 'Soğuk Doğal Kaynak Suyu (500ml)', sku: 'WATER-01', price: 15, stock: 120, category: 'drink' },
      { name: 'Odivon GYM Shaker (700ml)', sku: 'SHK-01', price: 180, stock: 20, category: 'accessory' },
    ];
    for (const p of defaults) {
      await this.createProduct(p);
    }
  }
}
