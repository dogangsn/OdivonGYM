import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { WorkoutPlan } from '../models/workout-plan.model';
import { WorkoutTemplate } from '../models/workout-template.model';
import { allPages } from './all-pages';

@Injectable({ providedIn: 'root' })
export class WorkoutsApi {
  private readonly api = inject(ApiClient);

  list(query?: Record<string, string | number | boolean | undefined>) {
    return allPages<WorkoutPlan>(this.api, '/gym/workouts', query);
  }

  create(body: unknown) {
    return this.api.post<WorkoutPlan>('/gym/workouts', body).pipe(map((r) => r.data));
  }

  update(id: string, body: unknown) {
    return this.api.patch<WorkoutPlan>(`/gym/workouts/${id}`, body).pipe(map((r) => r.data));
  }

  remove(id: string) {
    return this.api.delete<{ id: string }>(`/gym/workouts/${id}`).pipe(map((r) => r.data));
  }

  listTemplates(query?: Record<string, string | number | boolean | undefined>) {
    return allPages<WorkoutTemplate>(this.api, '/gym/workout-templates', query);
  }

  createTemplate(body: unknown) {
    return this.api.post<WorkoutTemplate>('/gym/workout-templates', body).pipe(map((r) => r.data));
  }

  updateTemplate(id: string, body: unknown) {
    return this.api.patch<WorkoutTemplate>(`/gym/workout-templates/${id}`, body).pipe(map((r) => r.data));
  }

  removeTemplate(id: string) {
    return this.api.delete<{ id: string }>(`/gym/workout-templates/${id}`).pipe(map((r) => r.data));
  }
}
