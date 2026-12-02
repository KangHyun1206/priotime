import {
  projectListResponseSchema,
  projectResponseSchema,
  type CreateProjectInput,
  type CreateTaskInput,
  type UpdateTaskInput,
  type UpdateProjectInput,
  type ScheduleInput,
} from '@priotime/shared';
import { apiRequest } from '../../lib/api-client.js';

export const projectKey = (id: string) => ['projects', 'detail', id] as const;
export async function saveTaskSchedule(
  id: string,
  input: ScheduleInput & { expectedVersion: number },
) {
  return projectResponseSchema.parse(
    await (
      await apiRequest(`/api/projects/${id}/schedule`, {
        method: 'POST',
        body: input,
      })
    ).json(),
  ).data;
}
export async function listProjects(
  status: 'active' | 'archived' | 'completed',
  signal?: AbortSignal,
) {
  return projectListResponseSchema.parse(
    await (
      await apiRequest(`/api/projects?status=${status}`, { signal })
    ).json(),
  ).data;
}
export async function getProject(id: string, signal?: AbortSignal) {
  return projectResponseSchema.parse(
    await (await apiRequest(`/api/projects/${id}`, { signal })).json(),
  ).data;
}
export async function createProject(input: CreateProjectInput) {
  return projectResponseSchema.parse(
    await (
      await apiRequest('/api/projects', { method: 'POST', body: input })
    ).json(),
  ).data;
}
export async function updateProject(id: string, input: UpdateProjectInput) {
  return projectResponseSchema.parse(
    await (
      await apiRequest(`/api/projects/${id}`, { method: 'PATCH', body: input })
    ).json(),
  ).data;
}
export async function createTask(id: string, input: CreateTaskInput) {
  return projectResponseSchema.parse(
    await (
      await apiRequest(`/api/projects/${id}/tasks`, {
        method: 'POST',
        body: input,
      })
    ).json(),
  ).data;
}
export async function updateTask(
  id: string,
  taskId: string,
  input: UpdateTaskInput,
) {
  return projectResponseSchema.parse(
    await (
      await apiRequest(`/api/projects/${id}/tasks/${taskId}`, {
        method: 'PATCH',
        body: input,
      })
    ).json(),
  ).data;
}
export async function deleteTask(
  id: string,
  taskId: string,
  expectedVersion: number,
) {
  return projectResponseSchema.parse(
    await (
      await apiRequest(`/api/projects/${id}/tasks/${taskId}`, {
        method: 'DELETE',
        body: { expectedVersion },
      })
    ).json(),
  ).data;
}
