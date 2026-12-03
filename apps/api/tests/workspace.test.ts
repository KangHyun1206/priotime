import request from 'supertest';
import mongoose from 'mongoose';
import MongoStore from 'connect-mongo';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { User } from '../src/db/models/user.js';
import { Project } from '../src/db/models/project.js';
import { Invitation, Friendship } from '../src/db/models/social.js';
import { NotificationState } from '../src/db/models/notification-state.js';
import {
  notificationsResponseSchema,
  dashboardResponseSchema,
  getToday,
} from '@priotime/shared';
import { AiUsage } from '../src/db/models/ai-usage.js';
import { testTaskProvider, testReplanProvider } from '../../../e2e/provider.js';

type Agent = ReturnType<typeof request.agent>;
let db: MongoMemoryServer;
let store: MongoStore;
let app: ReturnType<typeof createApp>;
let a: Agent;
let b: Agent;
let c: Agent;
import {
  PersonalNote,
  Message,
  PeerReview,
} from '../src/db/models/teamwork.js';
const origin = 'http://localhost:5173';
async function change(
  agent: Agent,
  path: string,
  body: object,
  method: 'post' | 'patch' | 'delete' = 'post',
) {
  const csrf = await agent.get('/api/auth/csrf');
  return agent[method](path)
    .set('Origin', origin)
    .set('X-CSRF-Token', csrf.body.data.csrfToken as string)
    .send(body);
}
async function account(handle: string) {
  const agent = request.agent(app);
  const input = {
    handle,
    email: `${handle}@example.com`,
    displayName: handle,
    password: 'test-only-password-123',
  };
  expect((await change(agent, '/api/auth/register', input)).status).toBe(201);
  expect((await change(agent, '/api/auth/login', input)).status).toBe(200);
  return agent;
}
async function project() {
  const response = await change(a, '/api/projects', {
    title: '함께 만드는 프로젝트',
  });
  expect(response.status).toBe(201);
  return response.body.data as { id: string; version: number };
}
beforeAll(async () => {
  db = await MongoMemoryServer.create({
    binary: { downloadDir: '.cache/mongodb' },
  });
  await mongoose.connect(db.getUri());
  await Promise.all([
    NotificationState.init(),
    User.init(),
    Project.init(),
    Invitation.init(),
    Friendship.init(),
    AiUsage.init(),
    PersonalNote.init(),
    Message.init(),
    PeerReview.init(),
  ]);
  store = MongoStore.create({ mongoUrl: db.getUri() });
  app = createApp(
    () => ({ ready: true, database: 'connected', message: '연결됨' }),
    {
      store,
      origin,
      secureCookies: false,
      sessionSecret: 'test-only-collaboration-secret-at-least-32-characters',
      authRequestLimit: 100,
      sessionRequestLimit: 1000,
    },
    {
      taskProvider: testTaskProvider,
      replanProvider: testReplanProvider,
      dailyLimit: 50,
    },
  );
  a = await account('social_owner');
  b = await account('social_member');
  c = await account('social_stranger');
}, 120000);
afterAll(async () => {
  await store?.close();
  await mongoose.disconnect();
  await db?.stop();
});

async function notifications(agent: Agent) {
  const result = await agent.get('/api/social/notifications');
  expect(result.status).toBe(200);
  return notificationsResponseSchema.parse(result.body).data;
}
async function join(base: string, handle = 'social_member', agent = b) {
  expect(
    (await change(a, `${base}/collaboration/invitations`, { handle })).status,
  ).toBe(201);
  const invite = await Invitation.findOne({
    projectId: base.split('/').at(-1),
    inviteeId: (await User.findOne({ handle }))!.id,
  });
  expect(
    (
      await change(
        agent,
        `/api/social/invitations/${invite!.id}`,
        { accept: true },
        'patch',
      )
    ).status,
  ).toBe(200);
}
async function version(base: string) {
  return (await a.get(base)).body.data.version as number;
}
describe('통합 대시보드와 개인 알림함', () => {
  it('프로젝트 초대 배지와 읽음 상태를 계정별로 저장하며 다른 사람의 읽음 요청을 거부한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    await change(a, `${base}/collaboration/invitations`, {
      handle: 'social_member',
    });
    const inbox = await notifications(b);
    const item = inbox.items.find(
      (item) => item.kind === 'invitation' && !item.isRead,
    )!;
    expect(item).toBeDefined();
    expect(inbox.invitationUnread).toBeGreaterThan(0);
    expect(
      (
        await change(c, '/api/social/notifications/read', {
          action: 'selected',
          ids: [item.id],
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await change(b, '/api/social/notifications/read', {
          action: 'selected',
          ids: [item.id],
        })
      ).status,
    ).toBe(200);
    expect(
      (await notifications(b)).items.find((row) => row.id === item.id)?.isRead,
    ).toBe(true);
    expect(
      (await NotificationState.findOne({
        userId: (await User.findOne({ handle: 'social_member' }))!.id,
      }))!.readKeys,
    ).toContain(item.id);
    expect((await request(app).get('/api/social/notifications')).status).toBe(
      401,
    );
    expect(
      (
        await b
          .post('/api/social/notifications/read')
          .send({ action: 'all', through: inbox.asOf })
      ).status,
    ).toBe(403);
    expect(
      (
        await change(b, '/api/social/notifications/read', {
          action: 'all',
          through: '2099-01-01T00:00:00.000Z',
        })
      ).status,
    ).toBe(400);
  });
  it('PM 요청·승인·담당 지정·종료 이벤트를 실제 수신자에게만 전달한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    await join(base);
    let current = (
      await change(a, `${base}/tasks`, {
        title: '알림 확인 작업',
        parentId: null,
        expectedVersion: await version(base),
      })
    ).body.data;
    current = (
      await change(a, `${base}/tasks`, {
        title: '알림 확인 서브',
        parentId: current.tasks[0].id,
        expectedVersion: current.version,
      })
    ).body.data;
    const taskId = current.tasks[1].id;
    const memberId = (await User.findOne({ handle: 'social_member' }))!.id;
    current = (
      await change(
        a,
        `${base}/team/tasks/${taskId}/assignee`,
        { userId: memberId, expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    expect(
      (await notifications(b)).items.some(
        (item) =>
          item.title === '작업 담당자 변경' && item.href.endsWith(taskId),
      ),
    ).toBe(true);
    expect(
      (await notifications(c)).items.some((item) =>
        item.detail.includes('알림 확인 서브'),
      ),
    ).toBe(false);
    current = (
      await change(
        b,
        `${base}/tasks/${taskId}`,
        { status: 'DONE', expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    expect(
      (await notifications(a)).items.some(
        (item) => item.title === 'PM 검토 요청',
      ),
    ).toBe(true);
    const pending = (await a.get(`${base}/team`)).body.data.requests[0];
    current = (
      await change(
        a,
        `${base}/team/requests/${pending.id}`,
        { decision: 'accept', expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    expect(
      (await notifications(a)).items.some(
        (item) => item.id === `request:${created.id}:${pending.id}`,
      ),
    ).toBe(false);
    expect(
      (await notifications(b)).items.some(
        (item) =>
          item.title === '요청 처리 결과' && item.detail.includes('수락'),
      ),
    ).toBe(true);
    current = (
      await change(a, `${base}/team/complete`, {
        confirmed: true,
        expectedVersion: current.version,
      })
    ).body.data;
    expect(current.status).toBe('completed');
    const ownerId = (await User.findOne({ handle: 'social_owner' }))!.id;
    for (const agent of [a, b]) {
      const reminder = (await notifications(agent)).items.find(
        (item) => item.id === `review:${created.id}`,
      );
      expect(reminder?.href).toBe(`/app/projects/${created.id}#peer-reviews`);
    }
    expect(
      (
        await change(b, `${base}/team/reviews`, {
          targetId: ownerId,
          scores: [5, 5, 5, 5, 5, 5],
        })
      ).status,
    ).toBe(201);
    expect(
      (await notifications(b)).items.some(
        (item) => item.id === `review:${created.id}`,
      ),
    ).toBe(false);
    expect(
      (await notifications(a)).items.some(
        (item) => item.title === '프로젝트 종료·동료 평가',
      ),
    ).toBe(true);
  });
  it('읽지 않은 초대도 수락·만료되면 알림에서 사라진다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    await change(a, `${base}/collaboration/invitations`, {
      handle: 'social_member',
    });
    const invite = (await Invitation.findOne({ projectId: created.id }))!;
    expect(
      (await notifications(b)).items.some((item) =>
        item.id.startsWith(`invite:${invite.id}:`),
      ),
    ).toBe(true);
    await change(
      b,
      `/api/social/invitations/${invite.id}`,
      { accept: true },
      'patch',
    );
    expect(
      (await notifications(b)).items.some((item) =>
        item.id.startsWith(`invite:${invite.id}:`),
      ),
    ).toBe(false);
    await change(a, `${base}/collaboration/invitations`, {
      handle: 'social_stranger',
    });
    const expired = (await Invitation.findOne({
      projectId: created.id,
      status: 'pending',
    }))!;
    await Invitation.updateOne(
      { _id: expired._id },
      { expiresAt: new Date(0) },
    );
    expect(
      (await notifications(c)).items.some((item) =>
        item.id.startsWith(`invite:${expired.id}:`),
      ),
    ).toBe(false);
  });
  it('버전 충돌로 실패한 변경에는 이벤트가 저장되지 않는다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    await join(base);
    const before = await Project.findById(created.id).lean();
    const current = await version(base);
    const results = await Promise.all([
      change(
        a,
        base,
        { description: '첫 동시 변경', expectedVersion: current },
        'patch',
      ),
      change(
        a,
        base,
        { description: '두 번째 동시 변경', expectedVersion: current },
        'patch',
      ),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect((await Project.findById(created.id).lean())!.events).toHaveLength(
      (before!.events ?? []).length + 1,
    );
  });
  it('다중 프로젝트의 미완료 리프와 PM 대기 건만 대시보드에 포함하며 추방 후 제외한다', async () => {
    const first = await project();
    const second = await project();
    const base = `/api/projects/${first.id}`;
    await join(base);
    const main = (
      await change(a, `${base}/tasks`, {
        title: '중복 표시하지 않을 메인',
        parentId: null,
        expectedVersion: await version(base),
      })
    ).body.data.tasks[0];
    await change(a, `${base}/tasks`, {
      title: '먼저 끝낼 서브',
      parentId: main.id,
      dueDate: getToday(),
      expectedVersion: await version(base),
    });
    await change(a, `/api/projects/${second.id}/tasks`, {
      title: '다른 프로젝트의 일',
      parentId: null,
      expectedVersion: await version(`/api/projects/${second.id}`),
    });
    const response = dashboardResponseSchema.parse(
      (await a.get('/api/social/dashboard')).body,
    ).data;
    expect(response.tasks.some((task) => task.id === main.id)).toBe(false);
    expect(response.tasks.some((task) => task.title === '먼저 끝낼 서브')).toBe(
      true,
    );
    expect(
      response.tasks.some((task) => task.title === '다른 프로젝트의 일'),
    ).toBe(true);
    expect(
      dashboardResponseSchema
        .parse((await b.get('/api/social/dashboard')).body)
        .data.tasks.some((task) => task.title === '다른 프로젝트의 일'),
    ).toBe(false);
    const memberId = (await User.findOne({ handle: 'social_member' }))!.id;
    expect(
      (
        await change(
          a,
          `${base}/team/members/${memberId}`,
          { expectedVersion: await version(base) },
          'delete',
        )
      ).status,
    ).toBe(200);
    expect(
      dashboardResponseSchema
        .parse((await b.get('/api/social/dashboard')).body)
        .data.tasks.some((task) => task.projectId === first.id),
    ).toBe(false);
    expect(
      (await notifications(b)).items.some(
        (item) =>
          item.title === '프로젝트 참여 해제' && item.href === '/app/projects',
      ),
    ).toBe(true);
  });
  it('메시지 알림·대화 읽음·모두 읽음은 다른 사람이나 이후 도착한 메시지에 영향을 주지 않는다', async () => {
    const ownerId = (await User.findOne({ handle: 'social_owner' }))!.id;
    const memberId = (await User.findOne({ handle: 'social_member' }))!.id;
    await Friendship.create({
      pairKey: [ownerId, memberId].sort().join(':'),
      requesterId: ownerId,
      recipientId: memberId,
      status: 'accepted',
    });
    await change(a, `/api/social/messages/${memberId}`, {
      text: '새 알림 메시지',
    });
    const first = await notifications(b);
    const message = first.items.find((item) => item.kind === 'message')!;
    expect(message.isRead).toBe(false);
    expect(
      (await notifications(c)).items.some(
        (item) => item.detail === '새 알림 메시지',
      ),
    ).toBe(false);
    const messageId = message.id.slice('message:'.length);
    expect(
      (
        await change(b, `/api/social/messages/${ownerId}/read`, {
          ids: [messageId],
        })
      ).status,
    ).toBe(200);
    expect(
      (await notifications(b)).items.find((item) => item.id === message.id)
        ?.isRead,
    ).toBe(true);
    expect(
      (
        await change(a, `/api/social/messages/${memberId}/read`, {
          ids: [messageId],
        })
      ).status,
    ).toBe(404);
    const snapshot = await notifications(b);
    await change(a, `/api/social/messages/${memberId}`, {
      text: '모두 읽기 이후의 메시지',
    });
    expect(
      (
        await change(b, '/api/social/notifications/read', {
          action: 'all',
          through: snapshot.asOf,
        })
      ).status,
    ).toBe(200);
    expect(
      (await notifications(b)).items.find(
        (item) => item.detail === '모두 읽기 이후의 메시지',
      )?.isRead,
    ).toBe(false);
    await Friendship.updateOne(
      { pairKey: [ownerId, memberId].sort().join(':') },
      { $set: { status: 'declined' } },
    );
    expect(
      (await notifications(b)).items.some(
        (item) =>
          item.kind === 'message' && item.detail === '모두 읽기 이후의 메시지',
      ),
    ).toBe(false);
  });
});
