import { useState } from 'react';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  reviewCriteria,
  teamResponseSchema,
  type ProjectDetail,
  type Person,
} from '@priotime/shared';
import { Modal } from '../projects/forms';
import { useCurrentUser } from '../auth/use-auth';
import { useCollaboration } from './use-collaboration';
import { useTeam, useTeamAction, teamKey } from './team-api';
import { socialWrite } from './api';
import { SocialError } from './SocialError';
import './teamwork.css';
import { PendingLabel } from '../../app/RequestFeedback';

const kindNames = {
  change: '완료·작업 변경',
  delete: '작업 제외',
  claim: '담당 지원',
  add: '완료 메인의 하위 추가',
  subtasks: '완료 메인의 AI 하위 추가',
};
const fieldNames: Record<string, string> = {
  title: '제목',
  description: '설명',
  status: '상태',
  weight: '난이도',
  dueDate: '마감',
  order: '순서',
  tasks: '추가 하위',
  parentId: '메인 ID',
};
const statusNames: Record<string, string> = {
  TODO: '할 일',
  IN_PROGRESS: '진행 중',
  DONE: '완료',
};
function display(value: unknown): string {
  return typeof value === 'string'
    ? (statusNames[value] ?? value)
    : value == null
      ? '미정'
      : Array.isArray(value)
        ? value
            .map((item) =>
              typeof item === 'object' && item && 'title' in item
                ? String(item.title)
                : String(item),
            )
            .join(', ')
        : String(value);
}

export function TeamPanel({ project }: { project: ProjectDetail }) {
  const navigate = useNavigate();
  const collaboration = useCollaboration(project.id);
  const team = useTeam(project.id);
  const user = useCurrentUser();
  const action = useTeamAction(project.id);
  const [confirmation, setConfirmation] = useState<{
    kind: 'kick' | 'transfer';
    person: Person;
  } | null>(null);
  const [closing, setClosing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const data = collaboration.data?.data;
  const people = data ? [data.owner, ...data.members] : [];
  const requests = team.data?.data.requests ?? [];
  const pending = requests.filter((request) => request.status === 'pending');
  const isPm = data?.role === 'owner';
  const active = project.status === 'active';
  const targets = people.filter(
    (person) =>
      person.id !== user.data?.id &&
      team.data?.data.reviewParticipantIds.includes(person.id),
  );
  return (
    <section id="team-management" className="social-panel team-panel">
      <h2>
        {project.status === 'completed'
          ? '종료 및 동료 평가'
          : 'PM 관리·승인 요청'}
      </h2>
      <p>
        PM: {data?.owner.displayName ?? '확인 중'}. 팀원의 완료 처리와 완료
        작업의 변경·삭제는 PM 수락 후 반영합니다. 메인 상태는 하위에서 자동
        계산합니다.
      </p>
      <SocialError error={team.error} />
      {active && isPm && (
        <div className="team-members-controls">
          {data?.members.map((person) => (
            <div className="social-row" key={person.id}>
              <strong>{person.displayName}</strong>
              <div className="row-actions">
                <button
                  className="button"
                  disabled={action.isPending}
                  onClick={() => setConfirmation({ kind: 'transfer', person })}
                >
                  {person.displayName}에게 PM 양도
                </button>
                <button
                  className="button"
                  disabled={action.isPending}
                  onClick={() => setConfirmation({ kind: 'kick', person })}
                >
                  {person.displayName} 추방
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {active && (
        <>
          <h3>검토 대기 {pending.length}건</h3>
          {!pending.length && <p>대기 중인 요청이 없습니다.</p>}
          {pending.map((request) => {
            const task = project.tasks.find(
              (task) => task.id === request.taskId,
            );
            const requester = people.find(
              (person) => person.id === request.requesterId,
            );
            return (
              <article
                id={`request-${request.id}`}
                className="approval-card"
                key={request.id}
              >
                <h4>
                  {kindNames[request.kind]} · {task?.title ?? '삭제된 작업'}
                </h4>
                <p>
                  {requester?.displayName ?? '이전 참여자'} ·{' '}
                  {new Date(request.createdAt).toLocaleString('ko-KR')}
                </p>
                {task && (
                  <p>
                    현재: {task.title} · {statusNames[task.status]} · 난이도{' '}
                    {task.weight}
                    {task.description && ` · ${task.description}`}
                  </p>
                )}
                {request.kind === 'delete' && (
                  <p>
                    승인 시 메인과 하위를 함께 제외합니다.{' '}
                    {project.tasks
                      .filter((child) => child.parentId === request.taskId)
                      .map((child) => child.title)
                      .join(', ')}
                  </p>
                )}
                {request.kind === 'claim' ? (
                  <p>
                    승인 시 {requester?.displayName}님을 담당자로 지정합니다.
                  </p>
                ) : (
                  <dl>
                    {Object.entries(request.payload).map(([key, value]) => (
                      <div key={key}>
                        <dt>{fieldNames[key] ?? key}</dt>
                        <dd>{display(value)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <div className="row-actions">
                  {isPm && (
                    <>
                      <button
                        className="button primary"
                        disabled={action.isPending}
                        onClick={() =>
                          action.mutate({
                            path: `/requests/${request.id}`,
                            method: 'PATCH',
                            body: {
                              expectedVersion:
                                team.data?.data.version ?? project.version,
                              decision: 'accept',
                            },
                          })
                        }
                      >
                        <PendingLabel
                          pending={
                            action.isPending &&
                            action.variables?.path ===
                              `/requests/${request.id}` &&
                            action.variables.body.decision === 'accept'
                          }
                          pendingText="수락 중…"
                        >
                          요청 수락
                        </PendingLabel>
                      </button>
                      <button
                        className="button"
                        disabled={action.isPending}
                        onClick={() =>
                          action.mutate({
                            path: `/requests/${request.id}`,
                            method: 'PATCH',
                            body: {
                              expectedVersion:
                                team.data?.data.version ?? project.version,
                              decision: 'reject',
                            },
                          })
                        }
                      >
                        <PendingLabel
                          pending={
                            action.isPending &&
                            action.variables?.path ===
                              `/requests/${request.id}` &&
                            action.variables.body.decision === 'reject'
                          }
                          pendingText="거절 중…"
                        >
                          요청 거절
                        </PendingLabel>
                      </button>
                    </>
                  )}
                  {request.requesterId === user.data?.id && (
                    <button
                      className="button"
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate({
                          path: `/requests/${request.id}`,
                          method: 'PATCH',
                          body: {
                            expectedVersion:
                              team.data?.data.version ?? project.version,
                            decision: 'cancel',
                          },
                        })
                      }
                    >
                      <PendingLabel
                        pending={
                          action.isPending &&
                          action.variables?.path ===
                            `/requests/${request.id}` &&
                          action.variables.body.decision === 'cancel'
                        }
                        pendingText="취소 중…"
                      >
                        내 요청 취소
                      </PendingLabel>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
          <details>
            <summary>최근 처리 이력</summary>
            {requests
              .filter((request) => request.status !== 'pending')
              .slice(-20)
              .reverse()
              .map((request) => (
                <p id={`request-${request.id}`} key={request.id}>
                  {project.tasks.find((task) => task.id === request.taskId)
                    ?.title ?? '제외된 작업'}{' '}
                  · {kindNames[request.kind]} ·{' '}
                  {request.status === 'accepted'
                    ? '수락'
                    : request.status === 'rejected'
                      ? '거절'
                      : '취소'}{' '}
                  ·{' '}
                  {people.find((person) => person.id === request.requesterId)
                    ?.displayName ?? '이전 참여자'}
                </p>
              ))}
          </details>
        </>
      )}
      <SocialError error={action.error} />
      {action.isSuccess && active && (
        <p role="status">처리 결과를 반영했습니다.</p>
      )}
      {active && isPm && (
        <button
          className="button primary"
          disabled={action.isPending}
          onClick={() => {
            setClosing(true);
            setConfirmed(false);
          }}
        >
          프로젝트 종료·동료 평가
        </button>
      )}
      {project.status === 'completed' && (
        <div id="peer-reviews">
          <p>
            종료일: {project.completedAt?.slice(0, 10)}. 작업과 참여자는 종료
            시점으로 고정됩니다. 동료별 6항목을 1~10점으로 한 번씩 평가할 수
            있습니다.
          </p>
          <p>
            참여자 전원이 다른 동료의 평가를 모두 제출한 뒤 이 프로젝트의 평가를
            배터리에 한꺼번에 반영합니다. 그 전에는 점수와 평가 인원에 반영하지
            않습니다. 제출자별 점수는 공개하지 않습니다.
          </p>
          {targets.length === 0 && <p>평가할 동료가 없습니다.</p>}
          {targets.map((target) =>
            team.data?.data.reviewedIds.includes(target.id) ? (
              <p key={target.id}>{target.displayName} · 평가 제출 완료</p>
            ) : (
              <PeerReviewForm
                key={target.id}
                target={target}
                projectId={project.id}
              />
            ),
          )}
        </div>
      )}
      {confirmation && (
        <Modal
          title={
            confirmation.kind === 'kick'
              ? '팀원 추방 확인'
              : 'PM 권한 양도 확인'
          }
          busy={action.isPending}
          onClose={() => setConfirmation(null)}
        >
          <p>
            {confirmation.kind === 'kick'
              ? `${confirmation.person.displayName}님의 프로젝트 접근과 담당 지정을 해제하고 대기 요청을 취소합니다. 기존 작업과 완료 기록은 유지됩니다.`
              : `${confirmation.person.displayName}님에게 PM 권한을 넘깁니다. 나는 일반 팀원이 되어 승인·초대·추방·종료 권한을 넘깁니다.`}
          </p>
          <SocialError error={action.error} />
          <div className="form-actions">
            <button
              className="button"
              disabled={action.isPending}
              onClick={() => setConfirmation(null)}
            >
              취소
            </button>
            <button
              className="button primary"
              disabled={action.isPending}
              onClick={() =>
                action.mutate(
                  {
                    path:
                      confirmation.kind === 'kick'
                        ? `/members/${confirmation.person.id}`
                        : '/transfer',
                    method: confirmation.kind === 'kick' ? 'DELETE' : 'POST',
                    body: {
                      expectedVersion: project.version,
                      ...(confirmation.kind === 'transfer'
                        ? { userId: confirmation.person.id }
                        : {}),
                    },
                  },
                  { onSuccess: () => setConfirmation(null) },
                )
              }
            >
              확인하고 {confirmation.kind === 'kick' ? '추방' : '양도'}
            </button>
          </div>
        </Modal>
      )}
      {closing && (
        <Modal
          title="프로젝트 종료 확인"
          busy={action.isPending}
          onClose={() => setClosing(false)}
        >
          <p>
            미완료 리프 {project.stats.todo + project.stats.inProgress}개, 검토
            대기 {pending.length}건입니다. 대기 요청은 먼저 처리해야 합니다.
            종료하면 작업·참여자·PM을 변경하거나 재개할 수 없으며 동료 평가
            화면으로 이동합니다.
          </p>
          <label className="ai-review-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>종료 후 변경할 수 없음을 확인했습니다.</span>
          </label>
          <SocialError error={action.error} />
          <button
            className="button primary"
            disabled={!confirmed || action.isPending || pending.length > 0}
            onClick={() =>
              action.mutate(
                {
                  path: '/complete',
                  body: { expectedVersion: project.version, confirmed: true },
                },
                {
                  onSuccess: () => {
                    setClosing(false);
                    navigate(`/app/projects/${project.id}#peer-reviews`);
                  },
                },
              )
            }
          >
            <PendingLabel
              pending={action.isPending}
              pendingText="프로젝트를 종료하고 있어요…"
            >
              종료 확정하고 동료 평가
            </PendingLabel>
          </button>
        </Modal>
      )}
    </section>
  );
}
function PeerReviewForm({
  projectId,
  target,
}: {
  projectId: string;
  target: Person;
}) {
  const client = useQueryClient();
  const [scores, setScores] = useState([5, 5, 5, 5, 5, 5]);
  const [confirmed, setConfirmed] = useState(false);
  const mutation = useMutation({
    meta: { pendingLabel: '동료 평가를 제출하고 있어요' },
    mutationFn: () =>
      socialWrite(`/api/projects/${projectId}/team/reviews`, {
        targetId: target.id,
        scores,
      }),
    onSuccess: () => {
      client.setQueryData<z.infer<typeof teamResponseSchema>>(
        teamKey(projectId),
        (current) =>
          current
            ? {
                ...current,
                data: {
                  ...current.data,
                  reviewedIds: [
                    ...new Set([...current.data.reviewedIds, target.id]),
                  ],
                },
              }
            : current,
      );
      void client.invalidateQueries({ queryKey: teamKey(projectId) });
      void client.invalidateQueries({ queryKey: ['social'] });
      void client.invalidateQueries({ queryKey: ['inbox'] });
      void client.invalidateQueries({ queryKey: ['my-reputation'] });
    },
  });
  return (
    <form
      className="peer-review"
      onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate();
      }}
    >
      <h3>{target.displayName} 동료 평가</h3>
      {reviewCriteria.map((criterion, index) => (
        <div key={criterion}>
          <label htmlFor={`review-${target.id}-${index}`}>
            {criterion} · {scores[index]}점
          </label>
          <input
            id={`review-${target.id}-${index}`}
            aria-label={`${target.displayName} ${criterion}`}
            type="range"
            min={1}
            max={10}
            step={1}
            value={scores[index]}
            disabled={mutation.isPending}
            onChange={(event) => {
              setScores((current) =>
                current.map((score, at) =>
                  at === index ? Number(event.target.value) : score,
                ),
              );
              setConfirmed(false);
            }}
          />
          <div className="range-labels">
            <span>1 · 매우 부족</span>
            <span>10 · 매우 우수</span>
          </div>
        </div>
      ))}
      <label className="ai-review-check">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        <span>
          {target.displayName}님과 함께 작업한 경험을 바탕으로 평가했으며 제출
          후 변경할 수 없음을 확인합니다.
        </span>
      </label>
      <button
        className="button primary"
        disabled={!confirmed || mutation.isPending}
      >
        <PendingLabel pending={mutation.isPending} pendingText="평가 제출 중…">
          평가 제출
        </PendingLabel>
      </button>
      <SocialError error={mutation.error} />
    </form>
  );
}
