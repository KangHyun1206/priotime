import { Router } from 'express';
import {
  notificationReadSchema,
  type NotificationItem,
} from '@priotime/shared';
import { NotificationState } from '../../db/models/notification-state.js';
import { Invitation, Friendship } from '../../db/models/social.js';
import { Message, PeerReview } from '../../db/models/teamwork.js';
import { Project } from '../../db/models/project.js';
import { User } from '../../db/models/user.js';
import { ApiError } from '../../middleware/errors.js';

export async function notificationFeed(me: string, now = new Date()) {
  const since = new Date(now.valueOf() - 30 * 86400000);
  const [state, invites, relations, projects] = await Promise.all([
    NotificationState.findOne({ userId: me }).lean(),
    Invitation.find({
      $or: [{ inviteeId: me }, { inviterId: me }],
      updatedAt: { $gte: since },
    })
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean(),
    Friendship.find({
      $or: [{ requesterId: me }, { recipientId: me }],
      status: { $in: ['pending', 'accepted'] },
    })
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean(),
    Project.find({
      $or: [
        { 'events.recipientIds': me },
        { ownerId: me, 'requests.status': 'pending' },
        { status: 'completed', reviewParticipantIds: me },
      ],
    })
      .select(
        'events requests ownerId memberIds title status completedAt reviewParticipantIds tasks.id tasks.title tasks.status tasks.deletedAt tasks.assigneeId',
      )
      .lean(),
  ]);
  const colleagues = relations
    .filter((item) => item.status === 'accepted')
    .map((item) =>
      item.requesterId.toString() === me ? item.recipientId : item.requesterId,
    );
  const messages = await Message.find({
    recipientId: me,
    senderId: { $in: colleagues },
    createdAt: { $gte: since },
  })
    .sort({ _id: -1 })
    .limit(100)
    .lean();
  const ids = [
    ...new Set([
      ...relations.flatMap((item) => [
        item.requesterId.toString(),
        item.recipientId.toString(),
      ]),
      ...messages.map((item) => item.senderId.toString()),
    ]),
  ];
  const [users, invitedProjects, reviews] = await Promise.all([
    User.find({ _id: { $in: ids } })
      .select('displayName')
      .lean(),
    Project.find({ _id: { $in: invites.map((item) => item.projectId) } })
      .select('title status ownerId memberIds')
      .lean(),
    PeerReview.find({
      projectId: { $in: projects.map((project) => project._id) },
      reviewerId: me,
    })
      .select('projectId targetId')
      .lean(),
  ]);
  const name = (id: string) =>
    users.find((user) => user._id.toString() === id)?.displayName ?? '동료';
  const items: NotificationItem[] = [];
  const add = (item: Omit<NotificationItem, 'isRead'>) => {
    if (new Date(item.createdAt) < since) return;
    items.push({
      ...item,
      isRead:
        new Date(item.createdAt).valueOf() <=
          (state?.readThrough?.valueOf() ?? 0) ||
        (state?.readKeys ?? []).includes(item.id),
    });
  };
  for (const invite of invites) {
    const project = invitedProjects.find((project) =>
      project._id.equals(invite.projectId),
    );
    const pending =
      invite.status === 'pending' &&
      invite.expiresAt > now &&
      project?.status === 'active' &&
      project.ownerId.equals(invite.inviterId) &&
      !project.memberIds.some((id) => id.equals(invite.inviteeId));
    if (invite.inviteeId.toString() === me && pending) {
      const sentAt = invite.sentAt ?? invite.createdAt;
      add({
        id: `invite:${invite._id}:${sentAt.toISOString()}`,
        kind: 'invitation',
        title: '프로젝트 초대가 도착했습니다',
        detail: `${invite.projectTitle ?? project?.title ?? '프로젝트'} · 수락을 기다리고 있습니다`,
        href: `/app/people#invitation-${invite._id}`,
        createdAt: sentAt.toISOString(),
      });
    } else if (
      invite.inviterId.toString() === me &&
      invite.status !== 'pending'
    )
      add({
        id: `invite-result:${invite._id}:${invite.updatedAt.toISOString()}`,
        kind: 'invitation',
        title: '보낸 초대의 처리 결과',
        detail: `${invite.projectTitle ?? '프로젝트'} 초대가 ${invite.status === 'accepted' ? '수락' : '거절'}되었습니다.`,
        href:
          project &&
          (project.ownerId.toString() === me ||
            project.memberIds.some((id) => id.toString() === me))
            ? `/app/projects/${invite.projectId}#project-collaboration`
            : '/app/projects',
        createdAt: invite.updatedAt.toISOString(),
      });
  }
  for (const relation of relations) {
    if (relation.status === 'pending' && relation.recipientId.toString() === me)
      add({
        id: `colleague:${relation._id}:${relation.updatedAt.toISOString()}`,
        kind: 'colleague',
        title: '동료 요청이 도착했습니다',
        detail: `${name(relation.requesterId.toString())}님이 동료로 연결하고 싶어합니다.`,
        href: `/app/people#colleague-${relation._id}`,
        createdAt: relation.updatedAt.toISOString(),
      });
    if (
      relation.status === 'accepted' &&
      relation.requesterId.toString() === me
    )
      add({
        id: `colleague-accepted:${relation._id}:${relation.updatedAt.toISOString()}`,
        kind: 'colleague',
        title: '동료 요청 수락',
        detail: `${name(relation.recipientId.toString())}님이 동료 요청을 수락했습니다.`,
        href: `/app/people#colleague-${relation._id}`,
        createdAt: relation.updatedAt.toISOString(),
      });
  }
  for (const message of messages)
    add({
      id: `message:${message._id}`,
      kind: 'message',
      title: `${name(message.senderId.toString())}님의 메시지`,
      detail: message.text.slice(0, 120),
      href: `/app/people?chat=${message.senderId}#message-${message._id}`,
      createdAt: message.createdAt.toISOString(),
    });
  for (const project of projects)
    if (project.status === 'active' && project.ownerId.toString() === me)
      for (const request of project.requests ?? [])
        if (
          request.status === 'pending' &&
          project.tasks.some(
            (task) =>
              task.id === request.taskId &&
              task.deletedAt === null &&
              (request.kind !== 'claim' ||
                (task.status !== 'DONE' && !task.assigneeId)),
          )
        )
          add({
            id: `request:${project._id}:${request.id}`,
            kind: 'project',
            title: 'PM 검토 요청',
            detail: `${project.title} · ${project.tasks.find((task) => task.id === request.taskId)?.title ?? '작업'}의 ${request.kind === 'claim' ? '담당 지원' : '변경'} 요청이 도착했습니다.`,
            href: `/app/projects/${project._id}#request-${request.id}`,
            createdAt: request.createdAt,
          });
  for (const project of projects) {
    const participants = (project.reviewParticipantIds ?? []).map(String);
    if (
      project.status === 'completed' &&
      participants.includes(me) &&
      participants.some(
        (id) =>
          id !== me &&
          !reviews.some(
            (review) =>
              review.projectId.equals(project._id) &&
              review.targetId.toString() === id,
          ),
      )
    )
      add({
        id: `review:${project._id}`,
        kind: 'project',
        title: '프로젝트 종료·동료 평가',
        detail: `${project.title}이 종료되었습니다. 여기를 눌러 ‘종료 및 동료 평가’에서 동료별 평가를 제출하세요. 전원 제출 후 배터리에 반영됩니다.`,
        href: `/app/projects/${project._id}#peer-reviews`,
        createdAt: (project.completedAt ?? now).toISOString(),
      });
    for (const event of project.events ?? [])
      if (
        event.recipientIds.includes(me) &&
        event.title !== 'PM 검토 요청' &&
        event.title !== '프로젝트 종료·동료 평가' &&
        (project.ownerId.toString() === me ||
          project.memberIds.some((id) => id.toString() === me) ||
          event.title === '프로젝트 참여 해제')
      )
        add({
          id: `event:${event.id}`,
          kind: 'project',
          title: event.title,
          detail: event.detail,
          href:
            event.href.includes('#') ||
            !event.href.startsWith(`/app/projects/${project._id}`)
              ? event.href
              : `${event.href}#${event.title === 'PM 권한 변경' ? 'project-collaboration' : 'project-overview'}`,
          createdAt: event.createdAt,
        });
  }
  items.sort(
    (a, b) =>
      b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  );
  const visible = items.slice(0, 200);
  return {
    items: visible,
    unread: visible.filter((item) => !item.isRead).length,
    invitationUnread: visible.filter(
      (item) =>
        !item.isRead &&
        (item.kind === 'invitation' || item.kind === 'colleague'),
    ).length,
    asOf: now.toISOString(),
  };
}
export async function readNotificationKeys(me: string, ids: string[]) {
  if (!ids.length) return;
  const pipeline = [
    {
      $set: {
        readKeys: {
          $slice: [
            {
              $concatArrays: [
                {
                  $filter: {
                    input: { $ifNull: ['$readKeys', []] },
                    as: 'key',
                    cond: { $not: [{ $in: ['$$key', ids] }] },
                  },
                },
                ids,
              ],
            },
            -1000,
          ],
        },
      },
    },
  ];
  try {
    await NotificationState.updateOne({ userId: me }, pipeline, {
      upsert: true,
      updatePipeline: true,
    });
  } catch (error) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('code' in error) ||
      error.code !== 11000
    )
      throw error;
    await NotificationState.updateOne({ userId: me }, pipeline, {
      updatePipeline: true,
    });
  }
}
export function createNotificationsRouter() {
  const router = Router();
  router.get('/', async (_req, res) =>
    res.json({ data: await notificationFeed(res.locals.user!.id) }),
  );
  router.post('/read', async (req, res) => {
    const input = notificationReadSchema.parse(req.body);
    const me = res.locals.user!.id;
    const feed = await notificationFeed(me);
    if (input.action === 'all' && new Date(input.through) > new Date(feed.asOf))
      throw new ApiError(
        400,
        'INVALID_READ_TIME',
        '아직 도착하지 않은 알림은 읽음 처리할 수 없습니다.',
      );
    if (
      input.action === 'selected' &&
      input.ids.some((id) => !feed.items.some((item) => item.id === id))
    )
      throw new ApiError(
        404,
        'NOT_FOUND',
        '본인의 현재 알림만 읽음 처리할 수 있습니다.',
      );
    if (input.action === 'selected') {
      await readNotificationKeys(me, input.ids);
      res.json({ data: { ok: true } });
      return;
    }
    const fields = {
      readThrough: {
        $max: [
          { $ifNull: ['$readThrough', new Date(0)] },
          new Date(input.through),
        ],
      },
    };
    try {
      await NotificationState.updateOne({ userId: me }, [{ $set: fields }], {
        upsert: true,
        updatePipeline: true,
      });
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 11000
      )
        throw error;
      await NotificationState.updateOne({ userId: me }, [{ $set: fields }], {
        updatePipeline: true,
      });
    }
    res.json({ data: { ok: true } });
  });
  return router;
}
