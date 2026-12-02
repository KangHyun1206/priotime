import type { QueryClient } from '@tanstack/react-query';
import type { PublicUser } from '@priotime/shared';
import { currentUserKey } from './use-auth.js';

export async function syncSession(
  client: QueryClient,
  user: PublicUser | null,
) {
  await client.cancelQueries();
  client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' });
  // 인증 쿼리를 유지해야 이미 구독 중인 헤더와 라우트 가드도 즉시 갱신됩니다.
  client.setQueryData(currentUserKey, user);
}
