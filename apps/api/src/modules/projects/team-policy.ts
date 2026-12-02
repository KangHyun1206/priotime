import { randomUUID } from 'node:crypto';
import type { HydratedDocument } from 'mongoose';
import {
  createTaskSchema,
  approveSubtasksSchema,
  updateTaskSchema,
  deriveTaskStatuses,
  taskListSchema,
  softDeleteTask,
  type TeamRequest,
  type Task,
} from '@priotime/shared';
import type { ProjectRecord } from '../../db/models/project.js';
import { ApiError } from '../../middleware/errors.js';

export type TeamProject = HydratedDocument<ProjectRecord>;
export function activeProject(project: TeamProject) {
  if (project.status !== 'active')
    throw new ApiError(
      409,
      'PROJECT_READ_ONLY',
      '보관 또는 종료된 프로젝트는 작업을 변경할 수 없습니다.',
    );
}
export function requirePm(project: TeamProject, userId: string) {
  if (project.ownerId.toString() !== userId)
    throw new ApiError(403, 'PM_ONLY', 'PM만 처리할 수 있습니다.');
}
export function fingerprint(project: TeamProject, taskId: string) {
  return JSON.stringify(
    project
      .toObject()
      .tasks.filter(
        (task) =>
          task.deletedAt === null &&
          (task.id === taskId || task.parentId === taskId),
      )
      .map((task) => ({ ...task, updatedAt: task.updatedAt?.toISOString() })),
  );
}
export function queueRequest(
  project: TeamProject,
  userId: string,
  taskId: string,
  kind: TeamRequest['kind'],
  payload: Record<string, unknown>,
) {
  const requests = project.toObject().requests ?? [];
  if (
    requests.some(
      (request) =>
        request.status === 'pending' &&
        request.taskId === taskId &&
        request.requesterId === userId,
    )
  )
    throw new ApiError(
      409,
      'REQUEST_PENDING',
      '이 작업에 대기 중인 요청이 있습니다. 먼저 취소하거나 PM 검토를 기다려주세요.',
    );
  if (requests.filter((request) => request.status === 'pending').length >= 100)
    throw new ApiError(400, 'REQUEST_LIMIT', '대기 중인 요청이 너무 많습니다.');
  project.requests = [
    ...requests.filter((request) => request.status === 'pending'),
    ...requests.filter((request) => request.status !== 'pending').slice(-100),
    {
      id: randomUUID(),
      requesterId: userId,
      taskId,
      kind,
      payload,
      fingerprint: fingerprint(project, taskId),
      status: 'pending',
      createdAt: new Date().toISOString(),
    },
  ];
  project.markModified('requests');
}
export function needsApproval(
  project: TeamProject,
  userId: string,
  taskId: string,
  completing = false,
) {
  return (
    project.ownerId.toString() !== userId &&
    (completing ||
      project.tasks.some(
        (task) =>
          task.deletedAt === null &&
          (task.id === taskId || task.parentId === taskId) &&
          task.status === 'DONE',
      ))
  );
}
export function applyRequest(project: TeamProject, request: TeamRequest) {
  const previous = project.toObject().tasks;
  const task = previous.find(
    (task) => task.id === request.taskId && task.deletedAt === null,
  );
  if (!task)
    throw new ApiError(
      409,
      'REQUEST_STALE',
      '요청의 작업이 더 이상 존재하지 않습니다.',
    );
  if (request.kind === 'claim') {
    if (task.parentId === null)
      throw new ApiError(
        400,
        'SUBTASK_ONLY',
        '서브 태스크에만 담당자를 지정할 수 있습니다.',
      );
    if (task.assigneeId || task.status === 'DONE')
      throw new ApiError(
        409,
        'TASK_ASSIGNED',
        '이미 담당자가 있거나 완료된 작업입니다.',
      );
    task.assigneeId = request.requesterId;
  } else if (request.kind === 'change') {
    const patch = updateTaskSchema
      .omit({ expectedVersion: true })
      .parse(request.payload);
    if (
      patch.status !== undefined &&
      previous.some(
        (child) => child.parentId === task.id && child.deletedAt === null,
      )
    )
      throw new ApiError(
        400,
        'INVALID_PARENT_STATUS',
        '메인의 상태는 하위에서 자동 계산합니다.',
      );
    Object.assign(task, patch, { updatedAt: new Date() });
  } else if (request.kind === 'delete') {
    project.tasks = softDeleteTask(previous, task.id);
    return;
  } else {
    const now = new Date();
    const fields =
      request.kind === 'add'
        ? [createTaskSchema.parse({ ...request.payload, expectedVersion: 0 })]
        : approveSubtasksSchema
            .parse({ ...request.payload, expectedVersion: 0 })
            .tasks.map((item, index) => ({
              ...item,
              parentId: task.id,
              dueDate: null,
              order: previous.length + index,
            }));
    const added = fields.map((item): Task => ({
      ...item,
      id: randomUUID(),
      parentId: task.id,
      status: 'TODO',
      source: request.kind === 'add' ? 'manual' : 'ai',
      deletedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    }));
    project.tasks = deriveTaskStatuses(
      taskListSchema.parse([...previous, ...added]),
      now,
      previous,
    );
    return;
  }
  project.tasks = deriveTaskStatuses(taskListSchema.parse(previous));
}
