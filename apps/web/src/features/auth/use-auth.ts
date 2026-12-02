import { useQuery } from '@tanstack/react-query';
import { getCurrentUser } from '../../lib/api-client.js';

export const currentUserKey = ['auth', 'me'] as const;
export function useCurrentUser() {
  return useQuery({
    queryKey: currentUserKey,
    queryFn: ({ signal }) => getCurrentUser(signal),
    retry: false,
    staleTime: 60000,
    refetchInterval: 60000,
    refetchOnWindowFocus: 'always',
  });
}
