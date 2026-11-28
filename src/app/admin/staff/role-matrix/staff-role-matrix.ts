import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { GymApi, GymPermissionAction, GymPermissionMap, GymRoleKey, GymRoleView } from '../../../core/api/gym.api';
import { AlertService } from '../../../core/services/alert.service';

type Matrix = Record<string, GymPermissionAction[]>;

const ACTIONS: { key: GymPermissionAction; short: string; label: string }[] = [
  { key: 'view', short: 'G', label: 'Görüntüle' },
  { key: 'create', short: 'E', label: 'Ekle' },
  { key: 'update', short: 'D', label: 'Düzenle' },
  { key: 'delete', short: 'S', label: 'Sil' },
];

/** Kaynakları ekranda gruplamak için; sunucunun bilmediği bir anahtar "Diğer"e düşer. */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Üye & Müşteri', keys: ['members', 'memberDocuments', 'guestMembers', 'wallet', 'receivables'] },
  { title: 'Antrenman, Ders & Ölçüm', keys: ['workouts', 'measurements', 'water', 'classes', 'gymAppointments', 'disciplines'] },
  { title: 'Turnike & Geçiş', keys: ['accessControl'] },
  { title: 'Satış, Kasa & Muhasebe', keys: ['packages', 'shop', 'accounting', 'gymSuppliers', 'eInvoice', 'campaigns'] },
  { title: 'İletişim', keys: ['sms', 'reminders'] },
  { title: 'Yönetim', keys: ['staff', 'branches', 'gymInfo', 'reports', 'gymAudit', 'saas'] },
];

/** Rol sütunlarının sırası ve renkleri (Patron sütunu ayrı: her zaman tam yetkili). */
const COLUMNS: { key: GymRoleKey; title: string; icon: string; tone: string }[] = [
  { key: 'manager', title: 'Genel Müdür', icon: 'manage_accounts', tone: 'indigo' },
  { key: 'reception', title: 'Resepsiyon', icon: 'support_agent', tone: 'amber' },
  { key: 'trainer', title: 'Antrenör', icon: 'fitness_center', tone: 'emerald' },
];

const ON_CLASS: Record<string, string> = {
  indigo: 'bg-indigo-600 text-white border-indigo-600',
  amber: 'bg-amber-500 text-white border-amber-500',
  emerald: 'bg-emerald-600 text-white border-emerald-600',
};

function matrixOf(permissions: GymPermissionMap, keys: string[]): Matrix {
  const result: Matrix = {};
  for (const key of keys) {
    const granted = permissions[key] ?? [];
    result[key] = ACTIONS.map((a) => a.key).filter((action) => granted.includes(action));
  }
  return result;
}

function sameMatrix(a: Matrix, b: Matrix): boolean {
  return Object.keys(a).every((key) => [...(a[key] ?? [])].sort().join() === [...(b[key] ?? [])].sort().join());
}

/**
 * Kurumsal yetki matrisi: sunucudaki gerçek salon rollerini (gym-manager, gym-reception,
 * gym-trainer) gösterir. Yalnızca salon sahibi değiştirip kaydedebilir; kayıt anında MainApi'de
 * geçerli olur. Patron her zaman tam yetkilidir ve sütunu kilitlidir.
 */
@Component({
  selector: 'app-staff-role-matrix',
  standalone: true,
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './staff-role-matrix.html',
})
export class StaffRoleMatrix {
  private readonly api = inject(GymApi);
  private readonly auth = inject(AuthService);
  private readonly alert = inject(AlertService);

  protected readonly actions = ACTIONS;
  protected readonly columns = COLUMNS;

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly resources = signal<{ key: string; label: string }[]>([]);
  readonly roles = signal<GymRoleView[]>([]);
  readonly saved = signal<Partial<Record<GymRoleKey, Matrix>>>({});
  readonly draft = signal<Partial<Record<GymRoleKey, Matrix>>>({});

  /** Sunucu da aynı kuralı uygular: PATCH /gym/roles yalnızca salon sahibine açık. */
  readonly canEdit = computed(() => this.auth.profile()?.role === 'owner');

  readonly groups = computed(() => {
    const byKey = new Map(this.resources().map((r) => [r.key, r]));
    const used = new Set<string>();
    const groups = GROUPS.map((group) => {
      const items = group.keys.map((key) => byKey.get(key)).filter((r): r is { key: string; label: string } => !!r);
      items.forEach((r) => used.add(r.key));
      return { title: group.title, items };
    }).filter((group) => group.items.length > 0);
    const rest = this.resources().filter((r) => !used.has(r.key));
    if (rest.length) groups.push({ title: 'Diğer', items: rest });
    return groups;
  });

  readonly dirtyRoles = computed(() =>
    COLUMNS.map((c) => c.key).filter((key) => {
      const draft = this.draft()[key];
      const saved = this.saved()[key];
      return !!draft && !!saved && !sameMatrix(draft, saved);
    }),
  );

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await firstValueFrom(this.api.listGymRoles());
      const keys = res.resources.map((r) => r.key);
      const saved: Partial<Record<GymRoleKey, Matrix>> = {};
      for (const role of res.roles) saved[role.key] = matrixOf(role.permissions, keys);
      this.resources.set(res.resources);
      this.roles.set(res.roles);
      this.saved.set(saved);
      this.draft.set(structuredClone(saved));
    } catch (err: any) {
      this.error.set(err?.error?.message || err?.message || 'Yetki matrisi yüklenemedi.');
    } finally {
      this.loading.set(false);
    }
  }

  has(role: GymRoleKey, resource: string, action: GymPermissionAction): boolean {
    return this.draft()[role]?.[resource]?.includes(action) ?? false;
  }

  changed(role: GymRoleKey, resource: string): boolean {
    const a = this.draft()[role]?.[resource] ?? [];
    const b = this.saved()[role]?.[resource] ?? [];
    return [...a].sort().join() !== [...b].sort().join();
  }

  chipClass(role: GymRoleKey, tone: string, resource: string, action: GymPermissionAction): string {
    return this.has(role, resource, action)
      ? ON_CLASS[tone]
      : 'bg-white dark:bg-slate-900 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700';
  }

  /** Ekle/Düzenle/Sil açılınca Görüntüle de açılır; Görüntüle kapanınca hepsi kapanır (sunucu da böyle saklar). */
  toggle(role: GymRoleKey, resource: string, action: GymPermissionAction): void {
    if (!this.canEdit() || this.saving()) return;
    const draft = structuredClone(this.draft());
    const current = new Set(draft[role]?.[resource] ?? []);
    if (current.has(action)) {
      if (action === 'view') current.clear();
      else current.delete(action);
    } else {
      current.add(action);
      current.add('view');
    }
    draft[role] = { ...(draft[role] ?? {}), [resource]: ACTIONS.map((a) => a.key).filter((a) => current.has(a)) };
    this.draft.set(draft);
  }

  resetToDefaults(role: GymRoleKey): void {
    const view = this.roles().find((r) => r.key === role);
    if (!view || !this.canEdit()) return;
    const draft = structuredClone(this.draft());
    draft[role] = matrixOf(view.defaults, this.resources().map((r) => r.key));
    this.draft.set(draft);
  }

  discard(): void {
    this.draft.set(structuredClone(this.saved()));
  }

  async save(): Promise<void> {
    const dirty = this.dirtyRoles();
    if (!dirty.length || !this.canEdit()) return;
    this.saving.set(true);
    try {
      const saved = { ...this.saved() };
      for (const key of dirty) {
        const view = await firstValueFrom(this.api.updateGymRole(key, this.draft()[key] ?? {}));
        saved[key] = matrixOf(view.permissions, this.resources().map((r) => r.key));
        this.roles.update((roles) => roles.map((r) => (r.key === key ? view : r)));
      }
      this.saved.set(saved);
      this.draft.set(structuredClone(saved));
      this.alert.toastSuccess('Yetkiler kaydedildi. Personelin bir sonraki işleminde geçerli olur.');
    } catch (err: any) {
      this.alert.error('Yetkiler kaydedilemedi', err?.error?.message || err?.message || 'Bilinmeyen bir hata oluştu.');
    } finally {
      this.saving.set(false);
    }
  }
}
