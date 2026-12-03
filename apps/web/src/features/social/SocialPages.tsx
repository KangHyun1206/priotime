import { useState } from 'react';
import { HandleSettings } from './HandleSettings';
import { SocialError } from './SocialError';
import { Link, useSearchParams } from 'react-router-dom';
import { InvitationInbox } from './Notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Messenger } from './Messenger';
import { Battery } from './Battery';
import type { Person } from '@priotime/shared';
import { HelpTip } from '../../app/HelpTip';
import { useCurrentUser } from '../auth/use-auth';
import { getFriends, getInvitations, searchPeople, socialWrite } from './api';

export function PeoplePage() {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const user = useCurrentUser();
  const [input, setInput] = useState('');
  const [lookup, setLookup] = useState('');
  const [notice, setNotice] = useState('');
  const [messaging, setMessaging] = useState<Person | null>(null);
  const friends = useQuery({
    queryKey: ['social', 'friends'],
    queryFn: ({ signal }) => getFriends(signal),
    refetchInterval: 15000,
  });
  const invitations = useQuery({
    queryKey: ['social', 'invitations'],
    queryFn: ({ signal }) => getInvitations(signal),
    refetchInterval: 15000,
  });
  const found = useQuery({
    queryKey: ['social', 'search', lookup],
    queryFn: ({ signal }) => searchPeople(lookup, signal),
    enabled: Boolean(lookup),
    retry: false,
  });
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onSuccess: () => {
      setNotice('처리했습니다. 목록이 갱신되었습니다.');
      void client.invalidateQueries({ queryKey: ['social'] });
      void client.invalidateQueries({ queryKey: ['projects'] });
      void client.invalidateQueries({ queryKey: ['inbox'] });
      void client.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
  const run = (task: () => Promise<void>) => {
    setNotice('');
    action.mutate(task);
  };
  const chat = params.get('chat');
  const requested = chat
    ? friends.data?.data.find(
        (item) => item.status === 'accepted' && item.user.id === chat,
      )?.user
    : null;
  const activeChat = messaging ?? requested;
  return (
    <>
      <div className="project-page-heading">
        <div>
          <div className="eyebrow">PEOPLE & INVITATIONS</div>
          <h1>동료와 초대</h1>
          <p>아이디로 찾고, 수락한 사람과 함께 진행하세요.</p>
        </div>
      </div>
      {activeChat && (
        <Messenger
          key={activeChat.id}
          colleague={activeChat}
          onClose={() => {
            setMessaging(null);
            setParams(
              (current) => {
                current.delete('chat');
                return current;
              },
              { replace: true },
            );
          }}
        />
      )}
      {chat && friends.data && !requested && (
        <p role="alert">
          이 대화는 현재 수락한 동료와 연결되어 있지 않아 열 수 없습니다.
        </p>
      )}
      <InvitationInbox />
      <HandleSettings />
      <section className="social-panel">
        <h2>
          아이디로 동료 찾기{' '}
          <HelpTip label="동료 검색 안내">
            @를 제외한 정확한 아이디로 찾습니다. 동료 수락과 프로젝트 초대
            수락은 별개이며, 동료가 되어도 프로젝트에 자동 참여하지 않습니다.
          </HelpTip>
        </h2>
        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            const next = input.trim().toLowerCase().replace(/^@/, '');
            if (next === lookup) void found.refetch();
            else setLookup(next);
          }}
        >
          <label htmlFor="person-handle">검색할 아이디</label>
          <input
            id="person-handle"
            value={input}
            maxLength={33}
            onChange={(event) => setInput(event.target.value)}
            required
            placeholder="blue_student"
            autoCapitalize="none"
          />
          <button className="button" type="submit" disabled={found.isFetching}>
            아이디 검색
          </button>
        </form>
        {found.isFetching && <p role="status">사용자를 찾고 있습니다…</p>}
        <SocialError error={found.error} />
        {lookup && found.data && !found.data.data.length && (
          <p role="status">일치하는 아이디가 없습니다.</p>
        )}
        {found.data?.data.map((person) => (
          <div className="social-row" key={person.id}>
            <span>
              <strong>{person.displayName}</strong> @{person.handle}
            </span>
            <button
              className="button"
              disabled={action.isPending || user.data?.id === person.id}
              onClick={() =>
                run(() =>
                  socialWrite('/api/social/friends', { handle: person.handle }),
                )
              }
            >
              동료 요청
            </button>
          </div>
        ))}
      </section>
      <SocialError error={action.error} />
      {notice && <p role="status">{notice}</p>}
      <section className="social-panel">
        <h2 id="colleague-requests">동료와 요청</h2>
        <SocialError error={friends.error} />
        {friends.isPending && <p role="status">목록을 불러오고 있습니다…</p>}
        {friends.data?.data.length === 0 && (
          <p>동료와 대기 중인 요청이 없습니다.</p>
        )}
        {friends.data?.data.map((relation) => (
          <div
            id={`colleague-${relation.id}`}
            className="social-row"
            key={relation.id}
          >
            <span>
              <strong>{relation.user.displayName}</strong> @
              {relation.user.handle} <Battery person={relation.user} />
              <small>
                {relation.status === 'accepted'
                  ? '동료'
                  : relation.direction === 'incoming'
                    ? '받은 동료 요청'
                    : '보낸 동료 요청 · 수락 대기'}
              </small>
            </span>
            <div className="row-actions">
              {relation.status === 'accepted' && (
                <button
                  className="button"
                  onClick={() => setMessaging(relation.user)}
                >
                  메시지
                </button>
              )}
              {relation.status === 'pending' &&
                relation.direction === 'incoming' && (
                  <>
                    <button
                      className="button primary"
                      disabled={action.isPending}
                      onClick={() =>
                        run(() =>
                          socialWrite(
                            `/api/social/friends/${relation.id}`,
                            { accept: true },
                            'PATCH',
                          ),
                        )
                      }
                    >
                      동료 수락
                    </button>
                    <button
                      className="button"
                      disabled={action.isPending}
                      onClick={() =>
                        run(() =>
                          socialWrite(
                            `/api/social/friends/${relation.id}`,
                            { accept: false },
                            'PATCH',
                          ),
                        )
                      }
                    >
                      거절
                    </button>
                  </>
                )}
              {(relation.status === 'accepted' ||
                relation.direction === 'outgoing') && (
                <button
                  className="button"
                  disabled={action.isPending}
                  onClick={() =>
                    run(() =>
                      socialWrite(
                        `/api/social/friends/${relation.id}`,
                        {},
                        'DELETE',
                      ),
                    )
                  }
                >
                  {relation.status === 'accepted' ? '동료 해제' : '요청 취소'}
                </button>
              )}
            </div>
          </div>
        ))}
      </section>
      <section className="social-panel">
        <h2>
          <span id="project-invitations">받은 프로젝트 초대</span>{' '}
          <HelpTip label="프로젝트 초대 안내">
            초대는 7일 동안 유효합니다. 수락하면 해당 프로젝트를 조회하고 작업과
            프로젝트 정보를 수정할 수 있습니다. PM만 보관과 초대를 관리합니다.
          </HelpTip>
        </h2>
        <SocialError error={invitations.error} />
        {invitations.isPending && (
          <p role="status">초대를 불러오고 있습니다…</p>
        )}
        {invitations.data?.data.length === 0 && (
          <p>대기 중인 프로젝트 초대가 없습니다.</p>
        )}
        {invitations.data?.data.map((invite) => (
          <div
            id={`invitation-${invite.id}`}
            className="social-row"
            key={invite.id}
          >
            <span>
              <strong>{invite.projectTitle}</strong>
              <small>
                @{invite.inviter.handle}님의 초대 ·{' '}
                {invite.expiresAt.slice(0, 10)}까지
              </small>
            </span>
            <div className="row-actions">
              <button
                className="button primary"
                disabled={action.isPending}
                onClick={() =>
                  run(() =>
                    socialWrite(
                      `/api/social/invitations/${invite.id}`,
                      { accept: true },
                      'PATCH',
                    ),
                  )
                }
              >
                프로젝트 참여
              </button>
              <button
                className="button"
                disabled={action.isPending}
                onClick={() =>
                  run(() =>
                    socialWrite(
                      `/api/social/invitations/${invite.id}`,
                      { accept: false },
                      'PATCH',
                    ),
                  )
                }
              >
                초대 거절
              </button>
            </div>
          </div>
        ))}
        <Link className="text-link" to="/app/projects">
          참여한 프로젝트 목록 보기
        </Link>
      </section>
    </>
  );
}
