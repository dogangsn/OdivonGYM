import { matchesSearch } from '../../core/search/search-text';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';
import { AlertService } from '../../core/services/alert.service';
import { PageHeader } from '../../shared/components/page-header/page-header';
import { SlideOver } from '../../shared/ui/slide-over';
import { Field } from '../../shared/ui/field';
import { firstError, formatMoney } from '../../shared/ui/ui-utils';
import { AdminShopService } from '../shop/admin-shop.service';
import { ShopProduct, isLowStock } from '../../core/models/shop-product.model';
import { Supplier } from '../../core/models/supplier.model';
import { AdminSuppliersService } from '../suppliers/admin-suppliers.service';
import { PermissionService } from '../../core/services/permission.service';
import { of } from 'rxjs';
import {
  DEFAULT_STOCK_CATEGORIES,
  StockCategoryItem,
  ensureCategoryKey,
  findProductCategory,
  resolveCategoryEmoji,
} from '../../core/models/stock-category.model';

@Component({
  selector: 'app-admin-products',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MatIconModule, PageHeader, SlideOver, Field, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-products.html',
  styleUrl: './admin-products.scss',
})
export class AdminProducts {
  private readonly fb = inject(FormBuilder);
  private readonly shopService = inject(AdminShopService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly alertService = inject(AlertService);
  private readonly suppliersService = inject(AdminSuppliersService);
  private readonly permissions = inject(PermissionService);
  /** Tedarikçi kayıtlarını görebilen kullanıcı formda listeden seçer; göremeyen serbest metin yazar. */
  protected readonly canSeeSuppliers = this.permissions.can('gymSuppliers');
  protected readonly canCreateSupplier = this.canSeeSuppliers && this.permissions.can('gymSuppliers', 'create');
  /** Ürünü tedarikçi kaydına bağlamak için (sipariş ve minimum stok listesi tedarikçiye göre süzülür). */
  protected readonly suppliers = toSignal(
    this.canSeeSuppliers ? this.suppliersService.watchSuppliers() : of([] as Supplier[]),
    { initialValue: [] as Supplier[] },
  );

  // Ürün formundan hızlı tedarikçi kaydı (yalnızca ad zorunlu; telefon isteğe bağlı)
  protected readonly quickSupplierOpen = signal(false);
  protected readonly quickSupplierName = signal('');
  protected readonly quickSupplierPhone = signal('');
  protected readonly savingQuickSupplier = signal(false);
  /** Yeni kaydedilen tedarikçi liste yenilenene kadar seçimde görünsün. */
  private readonly pendingSupplier = signal<Supplier | null>(null);
  protected readonly supplierOptions = computed<Supplier[]>(() => {
    const list = this.suppliers();
    const pending = this.pendingSupplier();
    return pending && !list.some((s) => s.id === pending.id) ? [...list, pending] : list;
  });

  openQuickSupplier(): void {
    this.quickSupplierName.set('');
    this.quickSupplierPhone.set('');
    this.quickSupplierOpen.set(true);
  }

  async saveQuickSupplier(): Promise<void> {
    const name = this.quickSupplierName().trim();
    if (name.length < 2 || this.savingQuickSupplier()) {
      this.alertService.toastError('Tedarikçi adı en az 2 karakter olmalı.');
      return;
    }
    this.savingQuickSupplier.set(true);
    try {
      const phone = this.quickSupplierPhone().trim();
      const id = await this.suppliersService.createSupplier({ name, phone, category: 'supplements', status: 'active' });
      this.pendingSupplier.set({ id, name, phone, status: 'active' } as Supplier);
      this.form.controls.supplierId.setValue(id);
      this.form.controls.supplierId.markAsDirty();
      this.quickSupplierOpen.set(false);
      this.alertService.toastSuccess(`${name} tedarikçi olarak eklendi ve seçildi.`);
    } catch (err: unknown) {
      this.alertService.toastError(err instanceof Error ? err.message : 'Tedarikçi eklenemedi.');
    } finally {
      this.savingQuickSupplier.set(false);
    }
  }

  protected readonly money = formatMoney;

  // Dynamic Stock Categories
  protected readonly stockCategories = toSignal(this.shopService.watchCategories(), {
    initialValue: [] as StockCategoryItem[],
  });

  /**
   * Ürün formundaki kategori kartları: salonun kategorileri (hiç yoksa varsayılanlar), ayrıca
   * düzenlenen ürünün listede olmayan eski kategorisi (seçili görünsün, kaydederken kaybolmasın).
   */
  protected readonly formCategories = computed<StockCategoryItem[]>(() => {
    const list = this.stockCategories();
    const base: StockCategoryItem[] = list.length
      ? list
      : DEFAULT_STOCK_CATEGORIES.map((c) => ({ ...c, tenantId: '' }));
    const current = this.selectedFormCategory();
    if (current && !base.some((c) => c.key === current)) {
      return [...base, { tenantId: '', key: current, name: current }];
    }
    return base;
  });

  /** Formdaki kategori değeri (signal; kart vurgusu bununla çizilir). */
  protected readonly selectedFormCategory = signal('');

  protected readonly filterCategories = computed(() => {
    const list = this.stockCategories();
    const seen = new Set<string>();
    const items: Array<{ id: string; key: string; name: string; label: string; icon: string; colorTag: string; rawId?: string }> = [
      { id: 'all', key: 'all', name: 'Tümü', label: 'Tümü', icon: '⚡', colorTag: 'indigo' },
    ];

    list.forEach((c, idx) => {
      const safeKey = ensureCategoryKey(c, idx);
      if (seen.has(safeKey)) return;
      seen.add(safeKey);
      items.push({
        id: safeKey,
        key: safeKey,
        name: c.name || safeKey,
        label: c.name || safeKey,
        icon: resolveCategoryEmoji(c.name || safeKey, c.icon),
        colorTag: c.colorTag || 'indigo',
        rawId: c.id,
      });
    });

    return items;
  });

  protected readonly selectedCategory = signal<string>('all');
  protected readonly search = signal<string>('');

  // Sayfalama (liste tarayıcıda süzülür, ekranda bir sayfası gösterilir)
  protected readonly pageSizeOptions = [10, 25, 50, 100];
  protected readonly pageSize = signal(25);
  protected readonly currentPage = signal(1);

  onSearch(value: string): void {
    this.search.set(value);
    this.currentPage.set(1);
  }

  onPageSizeChange(size: number | string): void {
    this.pageSize.set(Number(size) || 25);
    this.currentPage.set(1);
  }

  goToPage(page: number): void {
    this.currentPage.set(Math.min(Math.max(1, page), this.totalPages()));
  }

  toggleFilterCategory(id: string): void {
    this.currentPage.set(1);
    const target = id && id.trim() ? id.trim() : 'all';
    if (this.selectedCategory() === target) {
      this.selectedCategory.set('all');
    } else {
      this.selectedCategory.set(target);
    }
  }

  // Data
  private readonly productData = toSignal(this.shopService.watchProducts(), { initialValue: null });

  protected readonly products = computed(() => {
    const list = this.productData() ?? [];
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  });

  protected readonly lowStockCount = computed(
    () => this.products().filter((p) => p.status === 'active' && isLowStock(p)).length,
  );

  protected readonly totalStockUnits = computed(
    () => this.products().reduce((sum, p) => sum + (p.stock || 0), 0),
  );

  protected readonly totalStockValue = computed(
    () => this.products().reduce((sum, p) => sum + (p.price * (p.stock || 0)), 0),
  );

  protected readonly filteredProducts = computed(() => {
    const list = this.products();
    const cat = this.selectedCategory();
    const q = this.search().trim().toLowerCase();

    const categories = this.stockCategories();
    return list.filter((p) => {
      const productCat = findProductCategory(p.category, categories);
      const matchCat =
        cat === 'all' ||
        (productCat ? productCat.key === cat : (p.category ?? '').trim() === cat);
      const matchQuery =
        matchesSearch(q, p.name, p.sku, p.category);
      return matchCat && matchQuery;
    });
  });

  protected readonly totalItems = computed(() => this.filteredProducts().length);
  protected readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalItems() / this.pageSize())));
  /** Silme ya da süzme sonrası sayfa sayısı azalırsa son sayfada kalınır. */
  protected readonly safeCurrentPage = computed(() => Math.min(this.currentPage(), this.totalPages()));
  protected readonly startIndex = computed(() => (this.safeCurrentPage() - 1) * this.pageSize());
  protected readonly endIndex = computed(() => Math.min(this.startIndex() + this.pageSize(), this.totalItems()));
  protected readonly paginatedProducts = computed(() =>
    this.filteredProducts().slice(this.startIndex(), this.startIndex() + this.pageSize()),
  );
  protected readonly visiblePages = computed<number[]>(() => {
    const total = this.totalPages();
    let start = Math.max(1, this.safeCurrentPage() - 2);
    const end = Math.min(total, start + 4);
    start = Math.max(1, end - 4);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });

  // Drawer & Form
  protected readonly drawerOpen = signal(false);
  protected readonly editingProduct = signal<ShopProduct | null>(null);
  protected readonly submitting = signal(false);
  protected readonly seeding = signal(false);
  protected readonly errorMessage = signal('');

  protected readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required]],
    sku: ['', [Validators.required]],
    price: [0, [Validators.required, Validators.min(0)]],
    stock: [0, [Validators.required, Validators.min(0)]],
    category: ['protein', [Validators.required]],
    description: [''],
    cost: [0],
    supplier: [''],
    supplierId: [''],
    minStock: [null as number | null, [Validators.min(0)]],
    reorderQty: [null as number | null, [Validators.min(0)]],
    status: ['active' as ShopProduct['status']],
  });

  fieldErr(name: keyof typeof this.form.controls, messages: Record<string, string>): string {
    return firstError(this.form.controls[name], messages);
  }

  getCategoryItem(key?: string): StockCategoryItem | undefined {
    if (!key) return undefined;
    return findProductCategory(key, this.stockCategories());
  }

  getCategoryLabel(key: string): string {
    const found = this.getCategoryItem(key);
    return found ? found.name : key;
  }

  getCategoryIcon(key: string): string {
    const found = this.getCategoryItem(key);
    return resolveCategoryEmoji(found?.name || key, found?.icon);
  }

  selectCategory(cat: StockCategoryItem, index = 0): void {
    const key = ensureCategoryKey(cat, index);
    this.form.controls.category.setValue(key);
    this.form.controls.category.markAsDirty();
    this.selectedFormCategory.set(key);
  }

  isFormCategory(cat: StockCategoryItem, index = 0): boolean {
    return this.selectedFormCategory() === ensureCategoryKey(cat, index);
  }

  openCreate(): void {
    this.errorMessage.set('');
    this.quickSupplierOpen.set(false);
    this.editingProduct.set(null);
    const firstCat = this.stockCategories()[0];
    const defaultCat = firstCat ? ensureCategoryKey(firstCat, 0) : DEFAULT_STOCK_CATEGORIES[0].key;
    this.selectedFormCategory.set(defaultCat);
    this.form.reset({
      name: '',
      sku: `PRD-${Date.now().toString().slice(-4)}`,
      price: 0,
      stock: 10,
      category: defaultCat,
      description: '',
      cost: 0,
      supplier: '',
      supplierId: '',
      minStock: null,
      reorderQty: null,
      status: 'active',
    });
    this.form.controls.sku.enable();
    this.drawerOpen.set(true);
  }

  openEdit(p: ShopProduct): void {
    this.errorMessage.set('');
    this.quickSupplierOpen.set(false);
    this.editingProduct.set(p);
    const matchedCat = this.getCategoryItem(p.category);
    const category = matchedCat ? ensureCategoryKey(matchedCat) : (p.category ?? '').trim();
    this.selectedFormCategory.set(category);
    this.form.reset({
      name: p.name,
      sku: p.sku,
      price: p.price,
      stock: p.stock,
      category,
      description: p.description ?? '',
      cost: p.cost ?? 0,
      supplier: p.supplier ?? '',
      supplierId: p.supplierId ?? '',
      minStock: p.minStock ?? null,
      reorderQty: p.reorderQty ?? null,
      status: p.status,
    });
    this.form.controls.sku.disable();
    this.drawerOpen.set(true);
  }

  async quickAdjustStock(p: ShopProduct, delta: number): Promise<void> {
    const newStock = Math.max(0, p.stock + delta);
    try {
      await this.shopService.updateProduct(p.id, { stock: newStock });
      this.alertService.toastSuccess(`${p.name} stoğu güncellendi (${newStock} adet).`);
    } catch {
      this.alertService.toastError('Stok güncellenemedi.');
    }
  }

  async saveProduct(): Promise<void> {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      this.errorMessage.set('Lütfen zorunlu alanları (Ürün Adı, Barkod/SKU, Kategori, Satış Fiyatı, Stok) doldurunuz.');
      return;
    }

    this.submitting.set(true);
    this.errorMessage.set('');
    const raw = this.form.getRawValue();
    const linked = this.supplierOptions().find((s) => s.id === raw.supplierId);
    // Listeden seçim kaldırıldıysa önceki bağlı tedarikçinin adı da kalkar (eski serbest metin korunur).
    const unlinked = !linked && !!this.editingProduct()?.supplierId;
    const supplierFields = {
      supplier: linked?.name ?? (unlinked ? '' : raw.supplier),
      supplierId: linked?.id || (unlinked ? '' : undefined),
      minStock: raw.minStock ?? undefined,
      reorderQty: raw.reorderQty ?? undefined,
    };

    try {
      const editing = this.editingProduct();
      if (editing) {
        await this.shopService.updateProduct(editing.id, {
          name: raw.name,
          price: raw.price,
          stock: raw.stock,
          category: raw.category,
          description: raw.description,
          cost: raw.cost,
          ...supplierFields,
          status: raw.status,
        });
        this.alertService.toastSuccess('Ürün başarıyla güncellendi.');
      } else {
        await this.shopService.createProduct({
          name: raw.name,
          sku: raw.sku,
          price: raw.price,
          stock: raw.stock,
          category: raw.category,
          description: raw.description,
          cost: raw.cost,
          ...supplierFields,
        });
        this.alertService.toastSuccess('Yeni ürün başarıyla eklendi.');
      }
      this.drawerOpen.set(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Kaydedilirken hata oluştu.';
      this.errorMessage.set(msg);
    } finally {
      this.submitting.set(false);
    }
  }

  async deleteProduct(p: ShopProduct): Promise<void> {
    const confirmed = await this.alertService.deleteConfirm(p.name, 'Ürünü Sil');
    if (!confirmed) return;

    try {
      await this.shopService.deleteProduct(p.id);
      this.alertService.toastSuccess('Ürün silindi.');
    } catch {
      this.alertService.toastError('Ürün silinemedi.');
    }
  }

  async seedDefaultProducts(): Promise<void> {
    this.seeding.set(true);
    try {
      await this.shopService.seedDefaultProducts();
      this.alertService.toastSuccess('Örnek sporcu gıdası ve bar ürünleri yüklendi!');
    } catch {
      this.alertService.toastError('Ürünler yüklenirken hata oluştu.');
    } finally {
      this.seeding.set(false);
    }
  }
}
