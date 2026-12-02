import { appendProjectEvents } from './events.js';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { Error as MongooseError, type HydratedDocument } from 'mongoose';
import { z } from 'zod';
import {
  createTaskSchema,
  updateTaskSchema,
  updateProjectSchema,
  expectedVersionSchema,
  projectStatusSchema,
  projectSummarySchema,
  taskListSchema,
  MAX_TASKS,
  deriveTaskStatuses,
  softDeleteTask,
  type Task,
  approveSubtasksSchema,
  scheduleRequestSchema,
  planTaskSchedule,
} from '@priotime/shared';
import {
  Project,
  createProjectDocument,
  serializeProject,
  type ProjectRecord,
} from '../../db/models/project.js';
import { ApiError } from '../../middleware/errors.js';
import { findAccessibleProject } from '../auth/ownership.js';
import { createProjectCollaborationRouter } from '../social/router.js';
import { createTaskAssistantRouter } from '../ai/task-assistant.js';
import type { AiOptions } from '../ai/planner.js';
import { createTeamRouter } from './team-router.js';
import { needsApproval, queueRequest } from './team-policy.js';
import { createReplanRouter } from '../ai/replanning.js';

type ProjectDocument = HydratedDocument<ProjectRecord>;
declare module 'express-serve-static-core' {
  interface Locals {
    project?: ProjectDocument;
  }
}
export function versionCheck(
  project: ProjectDocument,
  expectedVersion: number,
) {
  if ((project.__v ?? 0) !== expectedVersion)
    throw new ApiError(
      409,
      'VERSION_CONFLICT',
      '다른 곳에서 수정된 프로젝트입니다. 작성 내용을 유지한 채 최신 데이터를 불러와 다시 확인해주세요.',
    );
}
function requireActive(project: ProjectDocument) {
  if (project.status !== 'active')
    throw new ApiError(
      409,
      'PROJECT_ARCHIVED',
      '보관된 프로젝트입니다. 먼저 복구해주세요.',
    );
}
export async function saveProject(project: ProjectDocument, actorId?: string) {
  const before = await Project.findById(project.id).lean();
  if (before) appendProjectEvents(project, before, actorId);
  // 같은 값으로 저장해도 버전 검사를 포함한 쓰기를 수행합니다.
  project.updatedAt = new Date();
  project.markModified('updatedAt');
  try {
    await project.save();
  } catch (error) {
    if (error instanceof MongooseError.VersionError)
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        '다른 곳에서 수정된 프로젝트입니다. 최신 데이터를 불러와 다시 확인해주세요.',
      );
    throw error;
  }
}
export function createProjectsRouter(ai?: AiOptions) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.vary('Cookie');
    next();
  });
  router.get('/', async (req, res) => {
    const { status } = z
      .object({ status: projectStatusSchema.default('active') })
      .parse(req.query);
    const projects = await Project.find({
      $or: [
        { ownerId: res.locals.user!.id },
        { memberIds: res.locals.user!.id },
      ],
      status,
    }).sort({ updatedAt: -1, _id: -1 });
    res.json({
      data: projects.map((project) =>
        projectSummarySchema.parse(serializeProject(project).data),
      ),
    });
  });
  router.post('/', async (req, res) => {
    const project = createProjectDocument(res.locals.user!.id, req.body);
    await project.save();
    res.status(201).json(serializeProject(project));
  });
  router.use('/:projectId', async (req, res, next) => {
    res.locals.project = await findAccessibleProject(
      req.params.projectId,
      res.locals.user!.id,
    );
    next();
  });
  router.use('/:projectId/team', createTeamRouter(saveProject));
  router.use('/:projectId/collaboration', createProjectCollaborationRouter());
  router.use('/:projectId/ai/replan', createReplanRouter(ai, saveProject));
  router.use('/:projectId/tasks/:taskId/ai', createTaskAssistantRouter(ai));
  router.get('/:projectId', (_req, res) => {
    res.json(serializeProject(res.locals.project!));
  });
  router.post('/:projectId/schedule', async (req, res) => {
    const project = res.locals.project!;
    if (project.ownerId.toString() !== res.locals.user!.id)
      throw new ApiError(
        403,
        'PM_ONLY',
        '순서에 따른 일괄 일정 배정은 PM만 할 수 있습니다.',
      );
    const { expectedVersion, ...input } = scheduleRequestSchema.parse(req.body);
    versionCheck(project, expectedVersion);
    requireActive(project);
    let plan;
    try {
      plan = planTaskSchedule(
        serializeProject(project).data.tasks,
        input,
        project.dueDate,
      );
    } catch (error) {
      throw new ApiError(
        400,
        'INVALID_SCHEDULE',
        error instanceof Error ? error.message : '일정 입력값을 확인하세요.',
      );
    }
    if (!plan.items.length)
      throw new ApiError(
        400,
        'NO_SCHEDULABLE_TASKS',
        '배정할 미완료 하위 작업이 없습니다.',
      );
    const changes = new Map(
      plan.items.filter((item) => item.changed).map((item) => [item.id, item]),
    );
    if (changes.size) {
      const tasks = project.toObject().tasks.map((task) => {
        const dates = changes.get(task.id);
        return dates
          ? {
              ...task,
              startDate: dates.startDate,
              dueDate: dates.dueDate,
              updatedAt: new Date(),
            }
          : task;
      });
      project.tasks = taskListSchema.parse(tasks);
      await saveProject(project, res.locals.user!.id);
    }
    res.json(serializeProject(project));
  });
  router.patch('/:projectId', async (req, res) => {
    const project = res.locals.project!;
    const { expectedVersion, ...input } = updateProjectSchema.parse(req.body);
    if (
      input.status !== undefined &&
      project.ownerId.toString() !== res.locals.user!.id
    )
      throw new ApiError(
        403,
        'OWNER_ONLY',
        '프로젝트 보관·복구는 PM만 할 수 있습니다.',
      );
    versionCheck(project, expectedVersion);
    if (
      project.status === 'archived' &&
      (input.status !== 'active' ||
        Object.keys(input).some((key) => key !== 'status'))
    )
      requireActive(project);
    if (project.status === 'completed') requireActive(project);
    Object.assign(project, input);
    await saveProject(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.delete('/:projectId', async (req, res) => {
    const project = res.locals.project!;
    if (project.ownerId.toString() !== res.locals.user!.id)
      throw new ApiError(403, 'OWNER_ONLY', 'PM만 보관할 수 있습니다.');
    versionCheck(
      project,
      expectedVersionSchema.parse(req.body).expectedVersion,
    );
    if (project.status === 'completed') requireActive(project);
    project.status = 'archived';
    await saveProject(project, res.locals.user!.id);
    res.status(204).end();
  });
  router.post('/:projectId/tasks', async (req, res) => {
    const project = res.locals.project!;
    const { expectedVersion, ...input } = createTaskSchema.parse(req.body);
    versionCheck(project, expectedVersion);
    requireActive(project);
    if (project.tasks.length >= MAX_TASKS)
      throw new ApiError(
        400,
        'TASK_LIMIT',
        '삭제 기록을 포함하여 프로젝트당 작업은 200개까지 만들 수 있습니다.',
      );
    const previous = project.toObject().tasks;
    const now = new Date();
    const task: Task = {
      ...input,
      id: randomUUID(),
      status: 'TODO',
      source: 'manual',
      deletedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const next = taskListSchema.parse([...previous, task]);
    if (
      input.parentId &&
      needsApproval(project, res.locals.user!.id, input.parentId)
    ) {
      queueRequest(project, res.locals.user!.id, input.parentId, 'add', input);
      await saveProject(project, res.locals.user!.id);
      res.json(serializeProject(project));
      return;
    }
    project.tasks = deriveTaskStatuses(next, now, previous);
    await saveProject(project, res.locals.user!.id);
    res.status(201).json(serializeProject(project));
  });
  router.post('/:projectId/tasks/:taskId/subtasks', async (req, res) => {
    const project = res.locals.project!;
    const { expectedVersion, tasks } = approveSubtasksSchema.parse(req.body);
    versionCheck(project, expectedVersion);
    requireActive(project);
    const previous = project.toObject().tasks;
    const parent = previous.find(
      (t) =>
        t.id === req.params.taskId &&
        t.deletedAt === null &&
        t.parentId === null,
    );
    if (!parent)
      throw new ApiError(404, 'NOT_FOUND', '메인 작업을 찾을 수 없습니다.');
    if (previous.length + tasks.length > MAX_TASKS)
      throw new ApiError(
        400,
        'TASK_LIMIT',
        '삭제 이력을 포함해 200개까지 저장할 수 있습니다.',
      );
    const existing = previous.filter(
      (t) => t.parentId === parent.id && t.deletedAt === null,
    );
    const normalize = (title: string) =>
      title.trim().toLocaleLowerCase('ko-KR');
    const existingTitles = new Set(existing.map((t) => normalize(t.title)));
    const titles = tasks.map((t) => normalize(t.title));
    if (
      new Set(titles).size !== titles.length ||
      titles.some((title) => existingTitles.has(title))
    )
      throw new ApiError(
        400,
        'DUPLICATE_TASK',
        '같은 이름의 하위 작업이 있습니다. 초안을 수정하세요.',
      );
    if (needsApproval(project, res.locals.user!.id, parent.id)) {
      queueRequest(project, res.locals.user!.id, parent.id, 'subtasks', {
        tasks,
      });
      await saveProject(project, res.locals.user!.id);
      res.json(serializeProject(project));
      return;
    }
    const now = new Date();
    const start = existing.length
      ? Math.max(...existing.map((t) => t.order)) + 1
      : 0;
    const next = tasks.map((task, index): Task => ({
      ...task,
      id: randomUUID(),
      parentId: parent.id,
      status: 'TODO',
      source: 'ai',
      dueDate: null,
      order: start + index,
      deletedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    }));
    project.tasks = deriveTaskStatuses(
      taskListSchema.parse([...previous, ...next]),
      now,
      previous,
    );
    await saveProject(project, res.locals.user!.id);
    res.status(201).json(serializeProject(project));
  });
  router.patch('/:projectId/tasks/:taskId', async (req, res) => {
    const project = res.locals.project!;
    const { expectedVersion, ...input } = updateTaskSchema.parse(req.body);
    versionCheck(project, expectedVersion);
    requireActive(project);
    const tasks = project.toObject().tasks;
    const task = tasks.find(
      (task) => task.id === req.params.taskId && task.deletedAt === null,
    );
    if (!task) throw new ApiError(404, 'NOT_FOUND', '작업을 찾을 수 없습니다.');
    taskListSchema.parse(
      tasks.map((item) => (item.id === task.id ? { ...item, ...input } : item)),
    );
    if (
      input.status !== undefined &&
      tasks.some(
        (child) => child.parentId === task.id && child.deletedAt === null,
      )
    )
      throw new ApiError(
        400,
        'INVALID_PARENT_STATUS',
        '하위 작업이 있는 메인 작업의 상태는 자동으로 계산됩니다.',
      );
    if (
      needsApproval(
        project,
        res.locals.user!.id,
        task.id,
        input.status === 'DONE',
      )
    ) {
      queueRequest(project, res.locals.user!.id, task.id, 'change', input);
      await saveProject(project, res.locals.user!.id);
      res.json(serializeProject(project));
      return;
    }
    Object.assign(task, input, { updatedAt: new Date() });
    project.tasks = deriveTaskStatuses(taskListSchema.parse(tasks));
    await saveProject(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.delete('/:projectId/tasks/:taskId', async (req, res) => {
    const project = res.locals.project!;
    versionCheck(
      project,
      expectedVersionSchema.parse(req.body).expectedVersion,
    );
    requireActive(project);
    if (!project.tasks.some((task) => task.id === req.params.taskId))
      throw new ApiError(404, 'NOT_FOUND', '작업을 찾을 수 없습니다.');
    if (
      needsApproval(
        project,
        res.locals.user!.id,
        req.params.taskId,
        softDeleteTask(project.toObject().tasks, req.params.taskId).some(
          (next) =>
            next.deletedAt === null &&
            next.status === 'DONE' &&
            project.tasks.find((old) => old.id === next.id)?.status !== 'DONE',
        ),
      )
    ) {
      queueRequest(
        project,
        res.locals.user!.id,
        req.params.taskId,
        'delete',
        {},
      );
      await saveProject(project, res.locals.user!.id);
      res.json(serializeProject(project));
      return;
    }
    project.tasks = softDeleteTask(project.toObject().tasks, req.params.taskId);
    await saveProject(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  return router;
}
