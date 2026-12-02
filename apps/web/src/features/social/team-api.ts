import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
    mutationFn: async ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body: object;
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
    onSuccess: async (project) => {
      client.setQueryData(projectKey(projectId), project);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['team', projectId] }),
        client.invalidateQueries({ queryKey: ['social'] }),
        client.invalidateQueries({ queryKey: ['projects', 'list'] }),
      ]);
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: projectKey(projectId) });
      void client.invalidateQueries({ queryKey: teamKey(projectId) });
    },
  });
}
