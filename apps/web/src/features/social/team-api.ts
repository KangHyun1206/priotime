import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { teamResponseSchema, projectResponseSchema } from '@priotime/shared';
import { apiRequest } from '../../lib/api-client';
import { socialRead } from './api';
import { projectKey } from '../projects/api';

export const teamKey = (id: string) => ['team', id] as const;
export function useTeam(id: string) {
  return useQuery({
    queryKey: teamKey(id),
    queryFn: ({ signal }) =>
      socialRead(`/api/projects/${id}/team`, teamResponseSchema, signal),
    refetchInterval: 10000,
  });
}
export function useTeamAction(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    meta: { pendingLabel: '프로젝트 변경사항을 반영하고 있어요' },
    mutationFn: async ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body: Record<string, unknown>;
      method?: 'POST' | 'PATCH' | 'DELETE';
    }) =>
      projectResponseSchema.parse(
        await (
          await apiRequest(`/api/projects/${projectId}/team${path}`, {
            method,
            body,
          })
        ).json(),
      ).data,
    onSuccess: (project, action) => {
      client.setQueryData(projectKey(projectId), project);
      client.setQueryData<z.infer<typeof teamResponseSchema>>(
        teamKey(projectId),
        (current) => {
          if (!current) return current;
          const decision = action.body.decision;
          const status =
            decision === 'accept'
              ? 'accepted'
              : decision === 'reject'
                ? 'rejected'
                : decision === 'cancel'
                  ? 'cancelled'
                  : undefined;
          return {
            ...current,
            data: {
              ...current.data,
              version: project.version,
              requests: current.data.requests.map((request) =>
                status && action.path === `/requests/${request.id}`
                  ? { ...request, status }
                  : request,
              ),
            },
          };
        },
      );
      void client.invalidateQueries({ queryKey: ['team', projectId] });
      void client.invalidateQueries({ queryKey: ['social'] });
      void client.invalidateQueries({ queryKey: ['projects', 'list'] });
      void client.invalidateQueries({ queryKey: ['inbox'] });
      void client.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: projectKey(projectId) });
      void client.invalidateQueries({ queryKey: teamKey(projectId) });
    },
  });
}
