import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { socialRead } from './api';
import { Battery } from './Battery';
import { SocialError } from './SocialError';
import { useCurrentUser } from '../auth/use-auth';
export function MyBattery() {
  const user = useCurrentUser();
  const query = useQuery({
    queryKey: ['my-reputation', user.data?.id],
    queryFn: ({ signal }) =>
      socialRead(
        '/api/social/reputation',
        z.object({
          data: z.object({
            battery: z.number().nullable(),
            reviewCount: z.number().int().nonnegative(),
            reviewerCount: z.number().int().nonnegative(),
          }),
        }),
        signal,
      ),
    refetchInterval: 15000,
    enabled: Boolean(user.data),
  });
  return (
    <section className="social-panel">
      <h2>나의 협업 배터리</h2>
      <SocialError error={query.error} />
      {query.isPending && <p role="status">평가를 확인하고 있습니다…</p>}
      {query.data && user.data && (
        <>
          <div className="my-battery-value">
            <Battery
              person={{
                ...user.data,
                handle: user.data.handle ?? 'unknown',
                ...query.data.data,
              }}
            />
            <strong>
              {query.data.data.battery == null
                ? '평가 없음'
                : `${query.data.data.battery}%`}
            </strong>
          </div>
          <p>
            평가한 동료 <strong>{query.data.data.reviewerCount}명</strong> ·
            받은 평가 {query.data.data.reviewCount}건
          </p>
          <p className="field-hint">
            같은 동료가 여러 프로젝트에서 평가해도 인원은 한 명으로 집계합니다.
            참여자 전원이 평가를 마친 프로젝트의 평가만 배터리와 인원·건수에
            반영합니다.
          </p>
        </>
      )}
    </section>
  );
}
