import { randomUUID } from 'node:crypto';
import type { ProjectRecord } from '../../db/models/project.js';
import type { TeamProject } from './team-policy.js';

/** 프로젝트 변경과 알림 이벤트를 같은 낙관적 잠금 저장에 포함합니다. */
export function appendProjectEvents(
  project: TeamProject,
  before: ProjectRecord,
  actorId?: string,
) {
  const next = project.toObject();
  const people = [
    next.ownerId.toString(),
    ...next.memberIds.map((id) => id.toString()),
  ];
  const events = next.events ?? [];
  const add = (
    recipientIds: string[],
    title: string,
    detail: string,
    href = `/app/projects/${project.id}`,
  ) => {
    const recipients = [...new Set(recipientIds)].filter(
      (id) => id !== actorId,
    );
    if (recipients.length)
      events.push({
        id: randomUUID(),
        recipientIds: recipients,
        title,
        detail,
        href,
        createdAt: new Date().toISOString(),
      });
  };
  let specific = false;
  for (const request of next.requests ?? []) {
    const old = before.requests?.find((item) => item.id === request.id);
    if (!old && request.status === 'pending') specific = true;
    if (old?.status === 'pending' && request.status !== old.status) {
      add(
        [request.requesterId],
        '요청 처리 결과',
        `${next.title} · 요청이 ${request.status === 'accepted' ? '수락' : request.status === 'rejected' ? '거절' : '취소'}되었습니다.`,
        people.includes(request.requesterId)
          ? `/app/projects/${project.id}#${next.status === 'active' ? `request-${request.id}` : 'team-management'}`
          : '/app/projects',
      );
      specific = true;
    }
  }
  if (before.ownerId.toString() !== next.ownerId.toString()) {
    add(
      people,
      'PM 권한 변경',
      `${next.title}의 PM이 변경되었습니다.`,
      `/app/projects/${project.id}#project-collaboration`,
    );
    specific = true;
  }
  for (const id of before.memberIds.map((id) => id.toString()))
    if (!people.includes(id)) {
      add(
        [id],
        '프로젝트 참여 해제',
        `${before.title}의 PM이 참여를 해제했습니다.`,
        '/app/projects',
      );
      specific = true;
    }
  if (before.status !== next.status) {
    add(
      people,
      next.status === 'completed'
        ? '프로젝트 종료·동료 평가'
        : next.status === 'archived'
          ? '프로젝트 보관'
          : '프로젝트 복구',
      next.status === 'completed'
        ? `${next.title}이 종료되었습니다. 함께한 동료를 평가해주세요.`
        : `${next.title}의 상태가 변경되었습니다.`,
    );
    specific = true;
  }
  for (const task of next.tasks) {
    const old = before.tasks.find((item) => item.id === task.id);
    if (old && (old.assigneeId ?? null) !== (task.assigneeId ?? null)) {
      add(
        [old.assigneeId, task.assigneeId].filter(
          (id): id is string => Boolean(id) && people.includes(id!),
        ),
        '작업 담당자 변경',
        `${next.title} · ${task.title}의 담당 지정이 변경되었습니다.`,
        `/app/projects/${project.id}#task-${task.id}`,
      );
      specific = true;
    }
  }
  if (
    !specific &&
    (before.title !== next.title ||
      before.description !== next.description ||
      before.dueDate !== next.dueDate ||
      JSON.stringify(before.tasks) !== JSON.stringify(next.tasks))
  ) {
    const changed = next.tasks.find(
      (task) =>
        task.deletedAt === null &&
        JSON.stringify(before.tasks.find((old) => old.id === task.id)) !==
          JSON.stringify(task),
    );
    add(
      people,
      '프로젝트 작업 업데이트',
      `${next.title}의 작업 또는 프로젝트 정보가 변경되었습니다.`,
      `/app/projects/${project.id}#${changed ? `task-${changed.id}` : 'project-overview'}`,
    );
  }
  project.events = events.slice(-200);
  project.markModified('events');
}
