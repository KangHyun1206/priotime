import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { HelpTip } from '../../app/HelpTip';
import { getFriends, socialWrite } from './api';
import { useCollaboration, collaborationKey } from './use-collaboration';
import { Battery } from './Battery';
import { SocialError } from './SocialError';

export function ProjectCollaboration({
  projectId,
  archived,
}: {
  projectId: string;
  archived: boolean;
}) {
  const query = useCollaboration(projectId);
  const client = useQueryClient();
  const [handle, setHandle] = useState('');
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onSuccess: async () => {
      setHandle('');
      await client.invalidateQueries({ queryKey: collaborationKey(projectId) });
    },
  });
  const data = query.data?.data;
  const friends = useQuery({
    queryKey: ['social', 'friends'],
    queryFn: ({ signal }) => getFriends(signal),
    enabled: data?.role === 'owner' && !archived,
    refetchOnMount: 'always',
    refetchInterval: 15000,
  });
  const colleagues =
    friends.data?.data.filter((item) => item.status === 'accepted') ?? [];
  return (
    <section id="project-collaboration" className="social-panel">
      <h2>
        함께하는 동료{' '}
        <HelpTip label="참여 권한 안내">
          PM와 초대를 수락한 참여자만 접근합니다. 팀원은 작업을 편집할 수 있지만
          완료 처리와 완료 작업 변경은 PM 승인이 필요합니다. 담당자
          지정·초대·추방·권한 양도·종료는 PM이 관리합니다. 동료 관계만으로는
          접근할 수 없습니다.
        </HelpTip>
      </h2>
      <SocialError error={query.error} />
      {query.isPending && <p role="status">참여자를 확인하고 있습니다…</p>}
      {data && (
        <>
          <div className="social-row">
            <span>
              {data.owner.displayName} @{data.owner.handle}{' '}
              <Battery person={data.owner} />
            </span>
            <span className="badge neutral">PM</span>
          </div>
          {data.members.map((member) => (
            <div key={member.id} className="social-row">
              <span>
                {member.displayName} @{member.handle}{' '}
                <Battery person={member} />
              </span>
              <span className="badge neutral">참여자</span>
            </div>
          ))}
          {data.role === 'owner' && !archived && (
            <section
              className="colleague-invite"
              aria-label="동료 목록에서 초대"
            >
              <div className="colleague-invite-heading">
                <h3>동료 목록에서 초대</h3>
                <button
                  className="button"
                  type="button"
                  disabled={friends.isFetching}
                  onClick={() => void friends.refetch()}
                >
                  {friends.isFetching ? '목록 확인 중…' : '동료 목록 새로고침'}
                </button>
              </div>
              {friends.isSuccess && colleagues.length > 0 && (
                <p className="field-hint">
                  연결된 동료 {colleagues.length}명 · 초대할 동료의 초대하기
                  버튼을 누르세요.
                </p>
              )}
              {friends.isPending && (
                <p role="status">동료를 불러오고 있습니다…</p>
              )}
              <SocialError error={friends.error} />
              {friends.isError && (
                <button
                  className="button"
                  onClick={() => void friends.refetch()}
                >
                  동료 다시 불러오기
                </button>
              )}
              {friends.isSuccess && colleagues.length === 0 && (
                <p className="field-hint">
                  연결된 동료가 없습니다. 아래에서 아이디로 초대할 수 있습니다.{' '}
                  <Link className="text-link" to="/app/people">
                    동료 연결하기
                  </Link>
                </p>
              )}
              {colleagues.map(({ user }) => {
                const member =
                  user.id === data.owner.id ||
                  data.members.some((item) => item.id === user.id);
                const pending = data.pending.some(
                  (item) => item.user.id === user.id,
                );
                return (
                  <div className="social-row" key={user.id}>
                    <span>
                      {user.displayName} @{user.handle}
                    </span>
                    <button
                      className="button"
                      disabled={
                        action.isPending ||
                        member ||
                        pending ||
                        data.members.length >= 20
                      }
                      onClick={() =>
                        action.mutate(() =>
                          socialWrite(
                            `/api/projects/${projectId}/collaboration/invitations`,
                            { handle: user.handle },
                          ),
                        )
                      }
                      aria-label={`${user.displayName} ${member ? '참여 중' : pending ? '초대 대기 중' : '초대하기'}`}
                    >
                      {member
                        ? '참여 중'
                        : pending
                          ? '초대 대기 중'
                          : '초대하기'}
                    </button>
                  </div>
                );
              })}
              {data.members.length >= 20 && (
                <p role="status">참여자는 최대 20명까지 초대할 수 있습니다.</p>
              )}
            </section>
          )}
          {data.role === 'owner' && !archived && (
            <form
              className="inline-form"
              onSubmit={(event) => {
                event.preventDefault();
                const target = handle.trim().toLowerCase().replace(/^@/, '');
                action.mutate(() =>
                  socialWrite(
                    `/api/projects/${projectId}/collaboration/invitations`,
                    { handle: target },
                  ),
                );
              }}
            >
              <label htmlFor="invite-handle">초대할 아이디</label>
              <input
                id="invite-handle"
                value={handle}
                maxLength={33}
                required
                onChange={(event) => setHandle(event.target.value)}
                placeholder="상대방의 정확한 아이디"
                autoCapitalize="none"
              />
              <button
                className="button"
                type="submit"
                disabled={action.isPending}
              >
                프로젝트 초대
              </button>
            </form>
          )}
          {data.pending.map((invite) => (
            <div className="social-row" key={invite.id}>
              <span>
                @{invite.user.handle}
                <small>
                  초대 수락 대기 · {invite.expiresAt.slice(0, 10)}까지
                </small>
              </span>
              <button
                className="button"
                disabled={action.isPending}
                onClick={() =>
                  action.mutate(() =>
                    socialWrite(
                      `/api/projects/${projectId}/collaboration/invitations/${invite.id}`,
                      {},
                      'DELETE',
                    ),
                  )
                }
              >
                초대 취소
              </button>
            </div>
          ))}
          <SocialError error={action.error} />
          {action.isSuccess && <p role="status">초대 상태를 반영했습니다.</p>}
        </>
      )}
      <p className="field-hint">
        받은 초대와 동료 요청은{' '}
        <Link className="text-link" to="/app/people">
          동료와 초대
        </Link>
        에서 확인하세요. 목록은 15초마다 갱신합니다.
      </p>
    </section>
  );
}
