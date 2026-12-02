import {
  createNotificationsRouter,
  readNotificationKeys,
} from './notifications.js';
import { dashboardTasks, dashboardSchedule, getToday } from '@priotime/shared';
import { serializeProject } from '../../db/models/project.js';
import { User } from '../../db/models/user.js';
import { Router } from 'express';
import { z } from 'zod';
import { messageInputSchema, noteInputSchema } from '@priotime/shared';
import {
  PersonalNote,
  Message,
  reputation,
  PeerReview,
} from '../../db/models/teamwork.js';
import { Friendship } from '../../db/models/social.js';
import { Project } from '../../db/models/project.js';
import { findAccessibleProject } from '../auth/ownership.js';
import { ApiError } from '../../middleware/errors.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
export function createWorkspaceRouter() {
  const router = Router();
  router.get('/reputation', async (_req, res) => {
    const id = res.locals.user!.id;
    const scores = (await reputation([id])).get(id)!;
    const reviewers = await PeerReview.distinct('reviewerId', { targetId: id });
    res.json({ data: { ...scores, reviewerCount: reviewers.length } });
  });
  router.use('/notifications', createNotificationsRouter());
  router.get('/dashboard', async (_req, res) => {
    const me = res.locals.user!.id;
    const projects = await Project.find({
      status: 'active',
      $or: [{ ownerId: me }, { memberIds: me }],
    }).sort({ updatedAt: -1 });
    const today = getToday();
    const views = projects.map(
      (project) => serializeProject(project, today).data,
    );
    const tasks = dashboardTasks(views, today);
    const assignees = await User.find({
      _id: {
        $in: [
          ...new Set(
            tasks.flatMap((task) => (task.assigneeId ? [task.assigneeId] : [])),
          ),
        ],
      },
    })
      .select('displayName')
      .lean();
    res.json({
      data: {
        today,
        schedule: dashboardSchedule(views),
        projects: projects.map((project) => ({
          id: project.id,
          title: project.title,
        })),
        tasks: tasks.map((task) => ({
          ...task,
          assigneeName:
            assignees.find((user) => user._id.toString() === task.assigneeId)
              ?.displayName ?? null,
        })),
        approvals: projects
          .filter((project) => project.ownerId.toString() === me)
          .flatMap((project) => {
            const count = (project.requests ?? []).filter(
              (request) => request.status === 'pending',
            ).length;
            return count
              ? [{ projectId: project.id, projectTitle: project.title, count }]
              : [];
          }),
        generatedAt: new Date().toISOString(),
      },
    });
  });
  router.get('/notes', async (_req, res) => {
    const me = res.locals.user!.id;
    const projects = await Project.find({
      $or: [{ ownerId: me }, { memberIds: me }],
    })
      .select('_id')
      .lean();
    const notes = await PersonalNote.find({
      userId: me,
      projectId: { $in: projects.map((project) => project._id) },
    }).lean();
    res.json({
      data: notes.map((note) => ({
        projectId: note.projectId.toString(),
        note: note.note,
      })),
    });
  });
  router.patch('/notes/:projectId', async (req, res) => {
    const me = res.locals.user!.id;
    const project = await findAccessibleProject(req.params.projectId, me);
    const { note } = noteInputSchema.parse(req.body);
    await PersonalNote.findOneAndUpdate(
      { userId: me, projectId: project.id },
      { $set: { note } },
      { upsert: true },
    );
    res.json({ data: { projectId: project.id, note } });
  });
  router.use('/messages/:userId', async (req, res, next) => {
    const target = objectId.parse(req.params.userId);
    const me = res.locals.user!.id;
    const relation = await Friendship.exists({
      pairKey: [me, target].sort().join(':'),
      status: 'accepted',
    });
    if (!relation)
      throw new ApiError(
        403,
        'COLLEAGUE_ONLY',
        '수락한 동료와만 메시지를 주고받을 수 있습니다.',
      );
    res.locals.messageTarget = target;
    next();
  });
  router.get('/messages/:userId', async (req, res) => {
    const me = res.locals.user!.id;
    const target = res.locals.messageTarget;
    const { before } = z
      .object({ before: objectId.optional() })
      .parse(req.query);
    const messages = await Message.find({
      $or: [
        { senderId: me, recipientId: target },
        { senderId: target, recipientId: me },
      ],
      ...(before ? { _id: { $lt: before } } : {}),
    })
      .sort({ _id: -1 })
      .limit(50)
      .lean();
    res.json({
      data: messages.reverse().map((message) => ({
        id: message._id.toString(),
        senderId: message.senderId.toString(),
        text: message.text,
        createdAt: message.createdAt.toISOString(),
      })),
    });
  });
  router.post('/messages/:userId/read', async (req, res) => {
    const { ids } = z
      .strictObject({ ids: z.array(objectId).min(1).max(100) })
      .parse(req.body);
    const owned = await Message.find({
      _id: { $in: ids },
      recipientId: res.locals.user!.id,
      senderId: res.locals.messageTarget,
    })
      .select('_id')
      .lean();
    if (owned.length !== new Set(ids).size)
      throw new ApiError(
        404,
        'NOT_FOUND',
        '본인에게 도착한 대화만 읽음 처리할 수 있습니다.',
      );
    await readNotificationKeys(
      res.locals.user!.id,
      owned.map((message) => `message:${message._id}`),
    );
    res.json({ data: { ok: true } });
  });
  router.post('/messages/:userId', async (req, res) => {
    const { text } = messageInputSchema.parse(req.body);
    const message = await Message.create({
      senderId: res.locals.user!.id,
      recipientId: res.locals.messageTarget,
      text,
    });
    res.status(201).json({ data: { id: message.id } });
  });
  return router;
}
