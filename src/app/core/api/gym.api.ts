import { Injectable, inject } from '@angular/core';
import { EMPTY, expand, map, reduce } from 'rxjs';
import { GymBranch } from '../models/gym-branch.model';
import { GymInfo } from '../models/gym-info.model';
import { GymMailTemplate } from '../models/gym-mail-template.model';
import { GymPackage } from '../models/gym-package.model';
import { StaffMember } from '../models/staff.model';
import { UserProfile } from '../models/user-profile.model';
import { ApiClient } from '../http/api-client';
import { allPages } from './all-pages';
import { nextCursorOf, unwrapList } from './unwrap';

export type GymRoleKey = 'manager' | 'reception' | 'trainer';
export type GymPermissionAction = 'view' | 'create' | 'update' | 'delete';
export type GymPermissionMap = Record<string, string[]>;

export interface GymRoleView {
  key: GymRoleKey;
  id: string;
  label: string;
  permissions: GymPermissionMap;
  defaults: GymPermissionMap;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface GymRolesResponse {
  resources: { key: string; label: string }[];
  actions: GymPermissionAction[];
  roles: GymRoleView[];
}

/** Safety stop for the member page loop (100 x 100 = 10,000 members). */
const MAX_MEMBER_PAGES = 100;

export function newestFirst(left: UserProfile, right: UserProfile): number {
  return (
    String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')) ||
    String(right.uid ?? '').localeCompare(String(left.uid ?? ''))
  );
}

@Injectable({ providedIn: 'root' })
export class GymApi {
  private readonly api = inject(ApiClient);

  /** One page (at most 100) of members; for searches and pickers. */
  listMembers(query?: Record<string, string | number | boolean | undefined>) {
    return this.api
      .get<UserProfile[]>('/gym/members', { limit: 100, ...query })
      .pipe(map((r) => unwrapList<UserProfile>(r.data).map((m) => asMember(m))));
  }

  /**
   * Every member: the API returns at most 100 per page, so `nextCursor` is followed until it ends.
   * Sorted newest first, as the single-page list used to be.
   */
  listAllMembers() {
    const seen = new Set<string>();
    const page = (cursor?: string) =>
      this.api
        .get<{ items: UserProfile[]; nextCursor?: string | null }>('/gym/members', { limit: 100, cursor })
        .pipe(
          map((r) => ({
            items: unwrapList<UserProfile>(r.data).map((m) => asMember(m)),
            nextCursor: nextCursorOf(r),
          })),
        );
    return page().pipe(
      expand((result, index) => {
        const next = result.nextCursor;
        if (!next || seen.has(next) || index >= MAX_MEMBER_PAGES) return EMPTY;
        seen.add(next);
        return page(next);
      }),
      reduce((all, result) => all.concat(result.items), [] as UserProfile[]),
      map((all) => {
        const byId = new Map<string, UserProfile>();
        all.forEach((member, index) => byId.set(member.uid || `#${index}`, member));
        return [...byId.values()].sort(newestFirst);
      }),
    );
  }

  /** Members changed since `since` (the previous answer's cursor), soft-deleted ones included. */
  memberChanges(since: string) {
    return this.api
      .get<{ items: UserProfile[]; complete: boolean; cursor: string }>('/gym/members/changes', { since })
      .pipe(map((r) => ({ items: (r.data.items ?? []).map((m) => asMember(m)), complete: r.data.complete === true, cursor: r.data.cursor })));
  }

  createMember(body: unknown) {
    return this.api.post<UserProfile>('/gym/members', body).pipe(map((r) => asMember(r.data)));
  }

  updateMember(id: string, body: unknown) {
    return this.api.patch<UserProfile>(`/gym/members/${id}`, body).pipe(map((r) => asMember(r.data)));
  }

  deleteMember(id: string) {
    return this.api.delete<{ id: string }>(`/gym/members/${id}`).pipe(map((r) => r.data));
  }

  renewMember(id: string, body: unknown) {
    return this.api.post<UserProfile>(`/gym/members/${id}/renew`, body).pipe(map((r) => asMember(r.data)));
  }

  freezeMember(id: string, body: unknown) {
    return this.api.post<UserProfile>(`/gym/members/${id}/freeze`, body).pipe(map((r) => asMember(r.data)));
  }

  cancelMember(id: string, body: unknown) {
    return this.api.post<UserProfile>(`/gym/members/${id}/cancel`, body).pipe(map((r) => asMember(r.data)));
  }

  listPackages(activeOnly = false) {
    return allPages<GymPackage>(this.api, '/gym/packages', { status: activeOnly ? 'active' : undefined });
  }

  createPackage(body: unknown) {
    return this.api.post<GymPackage>('/gym/packages', body).pipe(map((r) => r.data));
  }

  updatePackage(id: string, body: unknown) {
    return this.api.patch<GymPackage>(`/gym/packages/${id}`, body).pipe(map((r) => r.data));
  }

  deletePackage(id: string) {
    return this.api.delete<{ id: string }>(`/gym/packages/${id}`).pipe(map((r) => r.data));
  }

  listBranches() {
    return allPages<GymBranch>(this.api, '/gym/branches');
  }

  createBranch(body: unknown) {
    return this.api.post<GymBranch>('/gym/branches', body).pipe(map((r) => r.data));
  }

  updateBranch(id: string, body: unknown) {
    return this.api.patch<GymBranch>(`/gym/branches/${id}`, body).pipe(map((r) => r.data));
  }

  deleteBranch(id: string) {
    return this.api.delete<{ id: string }>(`/gym/branches/${id}`).pipe(map((r) => r.data));
  }

  listStaff() {
    return allPages<StaffMember>(this.api, '/gym/staff');
  }

  createStaff(body: unknown) {
    return this.api.post<StaffMember>('/gym/staff', body).pipe(map((r) => r.data));
  }

  /** Salon personel rolleri ve izin matrisi (GET herkese değil: Patron ve Genel Müdür). */
  listGymRoles() {
    return this.api.get<GymRolesResponse>('/gym/roles').pipe(map((r) => r.data));
  }

  /** Yalnızca salon sahibi: bir rolün izin matrisini kaydeder. */
  updateGymRole(key: GymRoleKey, permissions: GymPermissionMap) {
    return this.api.patch<GymRoleView>(`/gym/roles/${key}`, { permissions }).pipe(map((r) => r.data));
  }

  updateStaff(id: string, body: unknown) {
    return this.api.patch<StaffMember>(`/gym/staff/${id}`, body).pipe(map((r) => r.data));
  }

  deleteStaff(id: string) {
    return this.api.delete<{ id: string }>(`/gym/staff/${id}`).pipe(map((r) => r.data));
  }

  resendStaffInvite(id: string) {
    return this.api
      .post<{ success: boolean; message: string }>(`/gym/staff/${id}/resend-invite`, {})
      .pipe(map((r) => r.data));
  }

  getInfo() {
    return this.api.get<GymInfo | null>('/gym/info').pipe(map((r) => r.data));
  }

  patchInfo(body: unknown) {
    return this.api.patch<GymInfo>('/gym/info', body).pipe(map((r) => r.data));
  }

  seedDefaults() {
    return this.api.post('/gym/onboarding/defaults', {}).pipe(map((r) => r.data));
  }

  completeOnboarding(body: unknown) {
    return this.api.post('/gym/onboarding/complete', body).pipe(map((r) => r.data));
  }

  getMailTemplate() {
    return this.api.get<GymMailTemplate>('/gym/mail-template').pipe(map((r) => r.data));
  }

  updateMailTemplate(body: Partial<GymMailTemplate>) {
    return this.api.put<GymMailTemplate>('/gym/mail-template', body).pipe(map((r) => r.data));
  }
}

export { unwrapList } from './unwrap';

function asMember(member: UserProfile | (UserProfile & { id?: string }) | null | undefined): UserProfile {
  if (!member) {
    return member as unknown as UserProfile;
  }
  const id = member.uid || (member as { id?: string }).id || '';
  return {
    ...member,
    uid: id,
    role: member.role || 'user',
  };
}
