import { z } from 'zod';
import {
  peopleResponseSchema,
  friendResponseSchema,
  invitationsResponseSchema,
  collaborationResponseSchema,
  userResponseSchema,
} from '@priotime/shared';
import { apiRequest } from '../../lib/api-client';

export async function socialRead<T>(
  path: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
) {
  return schema.parse(await (await apiRequest(path, { signal })).json());
}
export const searchPeople = (handle: string, signal?: AbortSignal) =>
  socialRead(
    `/api/social/users?handle=${encodeURIComponent(handle)}`,
    peopleResponseSchema,
    signal,
  );
export const getFriends = (signal?: AbortSignal) =>
  socialRead('/api/social/friends', friendResponseSchema, signal);
export const getInvitations = (signal?: AbortSignal) =>
  socialRead('/api/social/invitations', invitationsResponseSchema, signal);
export const getCollaboration = (projectId: string, signal?: AbortSignal) =>
  socialRead(
    `/api/projects/${projectId}/collaboration`,
    collaborationResponseSchema,
    signal,
  );
export async function socialWrite(
  path: string,
  body: object,
  method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
) {
  await apiRequest(path, { method, body });
}
export async function updateHandle(handle: string) {
  return userResponseSchema.parse(
    await (
      await apiRequest('/api/social/profile', {
        method: 'PATCH',
        body: { handle },
      })
    ).json(),
  ).data;
}
