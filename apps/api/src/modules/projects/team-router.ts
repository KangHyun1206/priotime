import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { expectedVersionSchema, reviewInputSchema } from '@priotime/shared';
import { serializeProject } from '../../db/models/project.js';
import { PeerReview } from '../../db/models/teamwork.js';
import { ApiError } from '../../middleware/errors.js';
import {
  activeProject,
  requirePm,
  fingerprint,
  queueRequest,
  applyRequest,
  type TeamProject,
} from './team-policy.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
export function createTeamRouter(
  save: (project: TeamProject, actorId?: string) => Promise<void>,
) {
  const router = Router();
  function check(project: TeamProject, expectedVersion: number) {
    activeProject(project);
    if ((project.__v ?? 0) !== expectedVersion)
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        '최신 프로젝트를 확인하고 다시 처리하세요.',
      );
  }
  router.get('/', async (_req, res) => {
    const project = res.locals.project!;
    const reviews = await PeerReview.find({
      projectId: project.id,
      reviewerId: res.locals.user!.id,
    })
      .select('targetId')
      .lean();
    res.json({
      data: {
        version: project.__v ?? 0,
        requests: (project.toObject().requests ?? []).map(
          ({ fingerprint: _fingerprint, ...request }) => request,
        ),
        reviewedIds: reviews.map((review) => review.targetId.toString()),
        reviewParticipantIds: (project.reviewParticipantIds ?? []).map((id) =>
          id.toString(),
        ),
      },
    });
  });
  router.post('/tasks/:taskId/claim', async (req, res) => {
    const project = res.locals.project!;
    const { expectedVersion } = expectedVersionSchema.parse(req.body);
    check(project, expectedVersion);
    const task = project.tasks.find(
      (task) => task.id === req.params.taskId && task.deletedAt === null,
    );
    if (!task) throw new ApiError(404, 'NOT_FOUND', '작업을 찾을 수 없습니다.');
    if (task.parentId === null)
      throw new ApiError(
        400,
        'SUBTASK_ONLY',
        '담당자는 서브 태스크에만 지정하거나 요청할 수 있습니다.',
      );
    if (task.assigneeId || task.status === 'DONE')
      throw new ApiError(
        409,
        'TASK_ASSIGNED',
        '이미 담당자가 있거나 완료된 작업입니다.',
      );
    if (project.ownerId.toString() === res.locals.user!.id)
      task.assigneeId = res.locals.user!.id;
    else queueRequest(project, res.locals.user!.id, task.id, 'claim', {});
    await save(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.patch('/tasks/:taskId/assignee', async (req, res) => {
    const project = res.locals.project!;
    requirePm(project, res.locals.user!.id);
    const { expectedVersion, userId } = z
      .strictObject({
        expectedVersion: z.number().int().nonnegative(),
        userId: objectId.nullable(),
      })
      .parse(req.body);
    check(project, expectedVersion);
    if (
      userId &&
      userId !== project.ownerId.toString() &&
      !project.memberIds.some((id) => id.toString() === userId)
    )
      throw new ApiError(
        400,
        'INVALID_ASSIGNEE',
        '현재 참여한 동료만 지정할 수 있습니다.',
      );
    const task = project.tasks.find(
      (task) => task.id === req.params.taskId && task.deletedAt === null,
    );
    if (!task) throw new ApiError(404, 'NOT_FOUND', '작업을 찾을 수 없습니다.');
    if (task.parentId === null)
      throw new ApiError(
        400,
        'SUBTASK_ONLY',
        '담당자는 서브 태스크에만 지정하거나 요청할 수 있습니다.',
      );
    task.assigneeId = userId;
    task.updatedAt = new Date();
    await save(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.patch('/requests/:requestId', async (req, res) => {
    const project = res.locals.project!;
    const { expectedVersion, decision } = z
      .strictObject({
        expectedVersion: z.number().int().nonnegative(),
        decision: z.enum(['accept', 'reject', 'cancel']),
      })
      .parse(req.body);
    check(project, expectedVersion);
    const request = (project.requests ?? []).find(
      (item) => item.id === req.params.requestId && item.status === 'pending',
    );
    if (!request)
      throw new ApiError(404, 'NOT_FOUND', '대기 중인 요청이 없습니다.');
    if (decision === 'cancel') {
      if (request.requesterId !== res.locals.user!.id)
        throw new ApiError(
          403,
          'REQUESTER_ONLY',
          '본인의 요청만 취소할 수 있습니다.',
        );
    } else requirePm(project, res.locals.user!.id);
    if (decision === 'accept') {
      if (
        !project.memberIds.some(
          (id) => id.toString() === request.requesterId,
        ) &&
        project.ownerId.toString() !== request.requesterId
      )
        throw new ApiError(
          409,
          'REQUEST_STALE',
          '요청자가 현재 프로젝트에 참여하지 않습니다.',
        );
      if (
        request.kind !== 'claim' &&
        request.fingerprint !== fingerprint(project, request.taskId)
      )
        throw new ApiError(
          409,
          'REQUEST_STALE',
          '요청 후 작업이 변경되었습니다. 거절 후 최신 작업으로 다시 요청하세요.',
        );
      applyRequest(project, request);
    }
    request.status =
      decision === 'accept'
        ? 'accepted'
        : decision === 'reject'
          ? 'rejected'
          : 'cancelled';
    request.resolvedAt = new Date().toISOString();
    request.reviewerId = res.locals.user!.id;
    project.markModified('requests');
    await save(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.delete('/members/:userId', async (req, res) => {
    const project = res.locals.project!;
    requirePm(project, res.locals.user!.id);
    const { expectedVersion } = expectedVersionSchema.parse(req.body);
    check(project, expectedVersion);
    const userId = objectId.parse(req.params.userId);
    if (!project.memberIds.some((id) => id.toString() === userId))
      throw new ApiError(404, 'NOT_FOUND', '추방할 팀원이 없습니다.');
    project.memberIds = project.memberIds.filter(
      (id) => id.toString() !== userId,
    );
    project.tasks.forEach((task) => {
      if (task.assigneeId === userId) task.assigneeId = null;
    });
    project.requests = (project.toObject().requests ?? []).map((request) =>
      request.requesterId === userId && request.status === 'pending'
        ? {
            ...request,
            status: 'cancelled',
            resolvedAt: new Date().toISOString(),
          }
        : request,
    );
    await save(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.post('/transfer', async (req, res) => {
    const project = res.locals.project!;
    requirePm(project, res.locals.user!.id);
    const { expectedVersion, userId } = z
      .strictObject({
        expectedVersion: z.number().int().nonnegative(),
        userId: objectId,
      })
      .parse(req.body);
    check(project, expectedVersion);
    if (!project.memberIds.some((id) => id.toString() === userId))
      throw new ApiError(
        400,
        'INVALID_PM',
        '현재 참여한 팀원에게만 PM을 양도할 수 있습니다.',
      );
    const old = project.ownerId;
    project.ownerId = new Types.ObjectId(userId);
    project.memberIds = [
      ...project.memberIds.filter((id) => id.toString() !== userId),
      old,
    ];
    await save(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.post('/complete', async (req, res) => {
    const project = res.locals.project!;
    requirePm(project, res.locals.user!.id);
    const { expectedVersion, confirmed } = z
      .strictObject({
        expectedVersion: z.number().int().nonnegative(),
        confirmed: z.literal(true),
      })
      .parse(req.body);
    check(project, expectedVersion);
    if (!confirmed)
      throw new ApiError(400, 'CONFIRM_REQUIRED', '종료 확인이 필요합니다.');
    if (
      (project.requests ?? []).some((request) => request.status === 'pending')
    )
      throw new ApiError(
        409,
        'PENDING_REQUESTS',
        '종료 전에 대기 중인 승인 요청을 처리하세요.',
      );
    project.status = 'completed';
    project.completedAt = new Date();
    project.reviewParticipantIds = [project.ownerId, ...project.memberIds];
    await save(project, res.locals.user!.id);
    res.json(serializeProject(project));
  });
  router.post('/reviews', async (req, res) => {
    const project = res.locals.project!;
    const me = res.locals.user!.id;
    const { targetId, scores } = reviewInputSchema.parse(req.body);
    const participants = (project.reviewParticipantIds ?? []).map((id) =>
      id.toString(),
    );
    if (project.status !== 'completed')
      throw new ApiError(
        409,
        'PROJECT_NOT_COMPLETED',
        '종료된 프로젝트에서만 평가할 수 있습니다.',
      );
    if (
      targetId === me ||
      !participants.includes(me) ||
      !participants.includes(targetId)
    )
      throw new ApiError(
        403,
        'INVALID_REVIEW_TARGET',
        '함께 종료한 다른 동료만 평가할 수 있습니다.',
      );
    try {
      await PeerReview.create({
        projectId: project.id,
        reviewerId: me,
        targetId,
        scores,
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      )
        throw new ApiError(
          409,
          'ALREADY_REVIEWED',
          '이 프로젝트의 해당 동료 평가는 이미 제출했습니다.',
        );
      throw error;
    }
    res.status(201).json({ data: { ok: true } });
  });
  return router;
}
