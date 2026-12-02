import { useQuery } from '@tanstack/react-query';
import { getCollaboration } from './api';
export const collaborationKey = (id: string) =>
  ['social', 'project', id] as const;
export function useCollaboration(id: string) {
  return useQuery({
    queryKey: collaborationKey(id),
    queryFn: ({ signal }) => getCollaboration(id, signal),
    refetchInterval: 15000,
  });
}
