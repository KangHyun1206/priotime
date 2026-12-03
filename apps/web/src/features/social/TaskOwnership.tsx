import { useId } from 'react';
import type { ProjectDetail, PublicTask } from '@priotime/shared';
import { useCollaboration } from './use-collaboration';
import { useTeam, useTeamAction } from './team-api';
import { SocialError } from './SocialError';
import { useCurrentUser } from '../auth/use-auth';
import './teamwork.css';
import { PendingLabel } from '../../app/RequestFeedback';

export function TaskOwnership({
  project,
  task,
}: {
  project: ProjectDetail;
  task: PublicTask;
}) {
  const id = useId();
  const collaboration = useCollaboration(project.id);
  const team = useTeam(project.id);
  const user = useCurrentUser();
  const action = useTeamAction(project.id);
  const data = collaboration.data?.data;
  const people = data ? [data.owner, ...data.members] : [];
  const assigned = people.find((person) => person.id === task.assigneeId);
  const pending = team.data?.data.requests.some(
    (request) =>
      request.taskId === task.id &&
      request.requesterId === user.data?.id &&
      request.status === 'pending',
  );
  if (task.parentId === null) return null;
  return (
    <div className="task-ownership">
      <span className="assignee-sticker">
        {assigned ? `담당 · ${assigned.displayName}` : '담당자 미지정'}
      </span>
      {project.status === 'active' && data?.role === 'owner' && (
        <>
          <label className="sr-only" htmlFor={id}>
            {task.title} 담당자 지정
          </label>
          <select
            id={id}
            value={task.assigneeId ?? ''}
            disabled={action.isPending}
            onChange={(event) =>
              action.mutate({
                path: `/tasks/${task.id}/assignee`,
                method: 'PATCH',
                body: {
                  expectedVersion: project.version,
                  userId: event.target.value || null,
                },
              })
            }
          >
            <option value="">담당자 미지정</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.displayName}
                {person.id === project.pmId ? ' · PM' : ''}
              </option>
            ))}
          </select>
        </>
      )}
      {project.status === 'active' && data?.role === 'member' && (
        <button
          className="button"
          disabled={
            action.isPending ||
            Boolean(task.assigneeId) ||
            task.status === 'DONE' ||
            pending
          }
          title={
            task.assigneeId
              ? '이미 담당자가 지정되어 있습니다.'
              : 'PM에게 이 작업의 담당을 요청합니다.'
          }
          onClick={() =>
            action.mutate({
              path: `/tasks/${task.id}/claim`,
              body: { expectedVersion: project.version },
            })
          }
        >
          {pending ? 'PM 검토 대기' : '담당 요청'}
        </button>
      )}
      <SocialError error={action.error} />
      {action.isPending && (
        <span role="status">
          <PendingLabel pending>담당 변경 중…</PendingLabel>
        </span>
      )}
    </div>
  );
}
