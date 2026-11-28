import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { GymApi, GymRolesResponse } from '../../../core/api/gym.api';
import { AlertService } from '../../../core/services/alert.service';
import { StaffRoleMatrix } from './staff-role-matrix';

const RESPONSE: GymRolesResponse = {
  resources: [
    { key: 'members', label: 'Üyeler' },
    { key: 'accessControl', label: 'Turnike' },
  ],
  actions: ['view', 'create', 'update', 'delete'],
  roles: [
    { key: 'manager', id: 'gym-manager', label: 'Yönetici', permissions: { members: ['view', 'create', 'update', 'delete'], users: ['view'] }, defaults: { members: ['view'] }, updatedAt: null, updatedBy: null },
    { key: 'reception', id: 'gym-reception', label: 'Resepsiyon', permissions: { members: ['view', 'create'] }, defaults: { members: ['view', 'create'], accessControl: ['view'] }, updatedAt: null, updatedBy: null },
    { key: 'trainer', id: 'gym-trainer', label: 'Antrenör', permissions: { members: ['view'] }, defaults: { members: ['view'] }, updatedAt: null, updatedBy: null },
  ],
};

async function create(role: string) {
  const updateGymRole = jasmine.createSpy('updateGymRole').and.callFake((key: string, permissions: Record<string, string[]>) =>
    of({ ...RESPONSE.roles.find((r) => r.key === key)!, permissions }),
  );
  TestBed.configureTestingModule({
    imports: [StaffRoleMatrix],
    providers: [
      provideZonelessChangeDetection(),
      { provide: GymApi, useValue: { listGymRoles: () => of(RESPONSE), updateGymRole } },
      { provide: AuthService, useValue: { profile: signal({ uid: 'u1', role }) } },
      { provide: AlertService, useValue: { toastSuccess: () => undefined, error: () => undefined } },
    ],
  });
  const fixture = TestBed.createComponent(StaffRoleMatrix);
  const cmp = fixture.componentInstance;
  await cmp.load();
  return { cmp, updateGymRole };
}

describe('StaffRoleMatrix', () => {
  it('shows the real server permissions', async () => {
    const { cmp } = await create('owner');
    expect(cmp.has('reception', 'members', 'create')).toBeTrue();
    expect(cmp.has('reception', 'members', 'delete')).toBeFalse();
    expect(cmp.has('trainer', 'accessControl', 'view')).toBeFalse();
  });

  it('turns view on with any other action and everything off with view', async () => {
    const { cmp } = await create('owner');
    cmp.toggle('trainer', 'accessControl', 'create');
    expect(cmp.has('trainer', 'accessControl', 'view')).toBeTrue();
    expect(cmp.dirtyRoles()).toEqual(['trainer']);
    cmp.toggle('trainer', 'accessControl', 'view');
    expect(cmp.has('trainer', 'accessControl', 'create')).toBeFalse();
    expect(cmp.dirtyRoles()).toEqual([]);
  });

  it('saves only the changed roles', async () => {
    const { cmp, updateGymRole } = await create('owner');
    cmp.toggle('reception', 'members', 'delete');
    await cmp.save();
    expect(updateGymRole).toHaveBeenCalledTimes(1);
    expect(updateGymRole.calls.mostRecent().args[0]).toBe('reception');
    expect(updateGymRole.calls.mostRecent().args[1].members).toEqual(['view', 'create', 'delete']);
    expect(cmp.dirtyRoles()).toEqual([]);
  });

  it('restores defaults for one role', async () => {
    const { cmp } = await create('owner');
    cmp.resetToDefaults('reception');
    expect(cmp.has('reception', 'accessControl', 'view')).toBeTrue();
    expect(cmp.dirtyRoles()).toEqual(['reception']);
  });

  it('is read-only for a manager', async () => {
    const { cmp, updateGymRole } = await create('admin');
    expect(cmp.canEdit()).toBeFalse();
    cmp.toggle('manager', 'accessControl', 'view');
    expect(cmp.has('manager', 'accessControl', 'view')).toBeFalse();
    await cmp.save();
    expect(updateGymRole).not.toHaveBeenCalled();
  });
});
