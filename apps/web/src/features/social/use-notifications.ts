import { useQuery } from '@tanstack/react-query';
import { notificationsResponseSchema } from '@priotime/shared';
import { useCurrentUser } from '../auth/use-auth';
import { socialRead } from './api';
export function useNotifications() {
  const user = useCurrentUser();
  return useQuery({
    queryKey: ['inbox', user.data?.id ?? null],
    enabled: Boolean(user.data?.id),
    queryFn: ({ signal }) =>
      socialRead(
        '/api/social/notifications',
        notificationsResponseSchema,
        signal,
      ),
    refetchInterval: 15000,
    retry: false,
  });
}
