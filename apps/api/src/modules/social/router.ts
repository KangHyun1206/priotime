import { createWorkspaceRouter } from './workspace-router.js';
import { reputation } from '../../db/models/teamwork.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { handleSchema } from '@priotime/shared';
import { User, serializeUser, type UserRecord } from '../../db/models/user.js';
import { Friendship, Invitation } from '../../db/models/social.js';
import { Project } from '../../db/models/project.js';
import { ApiError } from '../../middleware/errors.js';
import type { HydratedDocument } from 'mongoose';

export function person(user: HydratedDocument<UserRecord>) {
  const { id, displayName, handle } = serializeUser(user);
  return { id, displayName, handle: handle! };
}
export async function findPerson(handle: string) {
  if (/^u_[a-f0-9]{24}$/.test(handle)) {
    return User.findOne({ _id: handle.slice(2), handle: { $exists: false } });
  }
  return User.findOne({ handle });
}
const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
const decisionSchema = z.strictObject({ accept: z.boolean() });
function duplicate(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}

export function createSocialRouter(requestLimit = 600) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.vary('Cookie');
    next();
  });
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: requestLimit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: {
        error: {
          code: 'RATE_LIMITED',
          message: '요청이 많습니다. 잠시 후 다시 시도하세요.',
        },
      },
    }),
  );
  router.use(createWorkspaceRouter());
  router.patch('/profile', async (req, res) => {
    const { handle } = z.strictObject({ handle: handleSchema }).parse(req.body);
    if (/^u_[a-f0-9]{24}$/.test(handle))
      throw new ApiError(400, 'RESERVED_HANDLE', '다른 아이디를 선택하세요.');
    try {
      const user = await User.findByIdAndUpdate(
        res.locals.user!.id,
        { $set: { handle } },
        { returnDocument: 'after', runValidators: true },
      );
      if (!user) throw new ApiError(401, 'UNAUTHORIZED', '다시 로그인하세요.');
      res.json({ data: serializeUser(user) });
    } catch (error) {
      if (duplicate(error))
        throw new ApiError(
          409,
          'HANDLE_IN_USE',
          '이미 사용 중인 아이디입니다.',
        );
      throw error;
    }
  });
  router.get('/users', async (req, res) => {
    const { handle } = z.object({ handle: handleSchema }).parse(req.query);
    const user = await findPerson(handle);
    res.json({ data: user ? [person(user)] : [] });
  });
  router.get('/friends', async (_req, res) => {
    const id = res.locals.user!.id;
    const relations = await Friendship.find({
      $or: [{ requesterId: id }, { recipientId: id }],
      status: { $in: ['pending', 'accepted'] },
    })
      .sort({ updatedAt: -1 })
      .limit(200);
    const people = await User.find({
      _id: {
        $in: relations.map((r) =>
          r.requesterId.toString() === id ? r.recipientId : r.requesterId,
        ),
      },
    });
    const batteries = await reputation(people.map((p) => p.id as string));
    const byId = new Map(
      people.map((p) => [
        p.id as string,
        { ...person(p), ...batteries.get(p.id as string) },
      ]),
    );
    res.json({
      data: relations.flatMap((r) => {
        const outgoing = r.requesterId.toString() === id;
        const user = byId.get(
          (outgoing ? r.recipientId : r.requesterId).toString(),
        );
        return user
          ? [
              {
                id: r.id,
                status: r.status,
                direction: outgoing ? 'outgoing' : 'incoming',
                user,
              },
            ]
          : [];
      }),
    });
  });
  router.post('/friends', async (req, res) => {
    const { handle } = z.strictObject({ handle: handleSchema }).parse(req.body);
    const target = await findPerson(handle);
    const id = res.locals.user!.id;
    if (!target)
      throw new ApiError(404, 'NOT_FOUND', '해당 아이디를 찾을 수 없습니다.');
    if (target.id === id)
      throw new ApiError(
        400,
        'SELF_REQUEST',
        '자신에게 동료 요청을 보낼 수 없습니다.',
      );
    const pairKey = [id, target.id as string].sort().join(':');
    try {
      const relation = await Friendship.findOneAndUpdate(
        { pairKey, status: 'declined' },
        {
          $set: { requesterId: id, recipientId: target.id, status: 'pending' },
        },
        { returnDocument: 'after' },
      );
      if (!relation)
        await Friendship.create({
          pairKey,
          requesterId: id,
          recipientId: target.id,
          status: 'pending',
        });
    } catch (error) {
      if (duplicate(error))
        throw new ApiError(
          409,
          'ALREADY_REQUESTED',
          '이미 동료이거나 대기 중인 요청이 있습니다. 동료 목록을 확인하세요.',
        );
      throw error;
    }
    res.status(201).json({ data: { ok: true } });
  });
  router.patch('/friends/:id', async (req, res) => {
    const id = objectId.parse(req.params.id);
    const { accept } = decisionSchema.parse(req.body);
    const relation = await Friendship.findOneAndUpdate(
      { _id: id, recipientId: res.locals.user!.id, status: 'pending' },
      { $set: { status: accept ? 'accepted' : 'declined' } },
    );
    if (!relation)
      throw new ApiError(
        404,
        'NOT_FOUND',
        '처리할 동료 요청을 찾을 수 없습니다.',
      );
    res.json({ data: { ok: true } });
  });
  router.delete('/friends/:id', async (req, res) => {
    const id = objectId.parse(req.params.id);
    const me = res.locals.user!.id;
    const relation = await Friendship.findOneAndUpdate(
      {
        _id: id,
        $or: [{ requesterId: me }, { recipientId: me }],
        status: { $ne: 'declined' },
      },
      { $set: { status: 'declined' } },
    );
    if (!relation)
      throw new ApiError(404, 'NOT_FOUND', '동료 관계를 찾을 수 없습니다.');
    res.status(204).end();
  });
  router.get('/invitations', async (_req, res) => {
    const invitations = await Invitation.find({
      inviteeId: res.locals.user!.id,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    })
      .sort({ createdAt: -1 })
      .limit(100);
    const [projects, inviters] = await Promise.all([
      Project.find({
        _id: { $in: invitations.map((i) => i.projectId) },
        status: 'active',
      }),
      User.find({ _id: { $in: invitations.map((i) => i.inviterId) } }),
    ]);
    res.json({
      data: invitations.flatMap((i) => {
        const project = projects.find((p) => p.id === i.projectId.toString());
        const inviter = inviters.find((u) => u.id === i.inviterId.toString());
        return project && inviter
          ? [
              {
                id: i.id,
                projectId: project.id,
                projectTitle: project.title,
                inviter: person(inviter),
                expiresAt: i.expiresAt.toISOString(),
              },
            ]
          : [];
      }),
    });
  });
  router.patch('/invitations/:id', async (req, res) => {
    const id = objectId.parse(req.params.id);
    const { accept } = decisionSchema.parse(req.body);
    const invitation = await Invitation.findOneAndUpdate(
      {
        _id: id,
        inviteeId: res.locals.user!.id,
        status: 'pending',
        expiresAt: { $gt: new Date() },
      },
      { $set: { status: accept ? 'accepted' : 'declined' } },
      { returnDocument: 'after' },
    );
    if (!invitation)
      throw new ApiError(
        404,
        'INVITATION_UNAVAILABLE',
        '초대가 만료되었거나 이미 처리되었습니다.',
      );
    if (accept) {
      try {
        const project = await Project.findOneAndUpdate(
          {
            _id: invitation.projectId,
            ownerId: invitation.inviterId,
            status: 'active',
            memberIds: { $ne: res.locals.user!.id },
            'memberIds.19': { $exists: false },
          },
          { $addToSet: { memberIds: res.locals.user!.id }, $inc: { __v: 1 } },
          { returnDocument: 'after' },
        );
        if (!project)
          throw new ApiError(
            409,
            'PROJECT_UNAVAILABLE',
            '참여할 수 없는 프로젝트입니다.',
          );
      } catch (error) {
        await Invitation.updateOne(
          { _id: invitation.id, status: 'accepted' },
          { $set: { status: 'pending' } },
        );
        throw error;
      }
    }
    res.json({
      data: { projectId: invitation.projectId.toString(), accepted: accept },
    });
  });
  return router;
}

export function createProjectCollaborationRouter() {
  const router = Router();
  router.get('/', async (_req, res) => {
    const project = res.locals.project!;
    const isOwner = project.ownerId.toString() === res.locals.user!.id;
    const [owner, members, batteries, invites] = await Promise.all([
      User.findById(project.ownerId),
      User.find({ _id: { $in: project.memberIds ?? [] } }),
      reputation([
        project.ownerId.toString(),
        ...project.memberIds.map((id) => id.toString()),
      ]),
      isOwner
        ? Invitation.find({
            projectId: project.id,
            status: 'pending',
            expiresAt: { $gt: new Date() },
          })
        : [],
    ]);
    const invited = await User.find({
      _id: { $in: invites.map((i) => i.inviteeId) },
    });
    if (!owner) throw new ApiError(404, 'NOT_FOUND', 'PM를 찾을 수 없습니다.');
    res.json({
      data: {
        role: isOwner ? 'owner' : 'member',
        owner: { ...person(owner), ...batteries.get(owner.id as string) },
        members: members.map((member) => ({
          ...person(member),
          ...batteries.get(member.id as string),
        })),
        pending: invites.flatMap((i) => {
          const user = invited.find((u) => u.id === i.inviteeId.toString());
          return user
            ? [
                {
                  id: i.id,
                  user: person(user),
                  expiresAt: i.expiresAt.toISOString(),
                },
              ]
            : [];
        }),
      },
    });
  });
  router.post('/invitations', async (req, res) => {
    const project = res.locals.project!;
    if (project.ownerId.toString() !== res.locals.user!.id)
      throw new ApiError(403, 'OWNER_ONLY', 'PM만 초대할 수 있습니다.');
    if (project.status !== 'active')
      throw new ApiError(
        409,
        'PROJECT_ARCHIVED',
        '보관을 해제한 뒤 초대하세요.',
      );
    const { handle } = z.strictObject({ handle: handleSchema }).parse(req.body);
    const user = await findPerson(handle);
    if (!user)
      throw new ApiError(404, 'NOT_FOUND', '해당 아이디를 찾을 수 없습니다.');
    if (
      user.id === res.locals.user!.id ||
      project.memberIds.some((id) => id.toString() === user.id)
    )
      throw new ApiError(409, 'ALREADY_MEMBER', '이미 참여 중인 사용자입니다.');
    if (project.memberIds.length >= 20)
      throw new ApiError(400, 'MEMBER_LIMIT', '참여자는 20명까지 가능합니다.');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await Invitation.findOneAndUpdate(
      { projectId: project.id, inviteeId: user.id },
      {
        $set: {
          inviterId: res.locals.user!.id,
          status: 'pending',
          expiresAt,
          sentAt: new Date(),
          projectTitle: project.title,
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    res.status(201).json({ data: { ok: true } });
  });
  router.delete('/invitations/:id', async (req, res) => {
    const project = res.locals.project!;
    if (project.ownerId.toString() !== res.locals.user!.id)
      throw new ApiError(403, 'OWNER_ONLY', 'PM만 초대를 취소할 수 있습니다.');
    const result = await Invitation.findOneAndUpdate(
      {
        _id: objectId.parse(req.params.id),
        projectId: project.id,
        status: 'pending',
      },
      { $set: { status: 'declined' } },
    );
    if (!result)
      throw new ApiError(404, 'NOT_FOUND', '취소할 초대가 없습니다.');
    res.status(204).end();
  });
  return router;
}
