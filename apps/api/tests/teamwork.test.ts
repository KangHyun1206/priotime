import request from 'supertest';
import mongoose from 'mongoose';
import MongoStore from 'connect-mongo';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { User } from '../src/db/models/user.js';
import { Project } from '../src/db/models/project.js';
import { Invitation, Friendship } from '../src/db/models/social.js';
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

async function sharedProject() {
  const created = await project();
  const base = `/api/projects/${created.id}`;
  for (const handle of ['social_member', 'social_stranger']) {
    expect(
      (await change(a, `${base}/collaboration/invitations`, { handle })).status,
    ).toBe(201);
    const invite = await Invitation.findOne({
      projectId: created.id,
      inviteeId: (await User.findOne({ handle }))!.id,
    });
    expect(
      (
        await change(
          handle === 'social_member' ? b : c,
          `/api/social/invitations/${invite!.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(200);
  }
  return { base, current: (await a.get(base)).body.data };
}
async function add(
  agent: Agent,
  base: string,
  title: string,
  parentId: string | null = null,
  weight = 1,
) {
  const current = (await agent.get(base)).body.data;
  const response = await change(agent, `${base}/tasks`, {
    title,
    parentId,
    weight,
    expectedVersion: current.version,
  });
  expect(response.status).toBe(201);
  return response.body.data;
}
async function latest(base: string) {
  return (await a.get(base)).body.data;
}
async function decide(base: string, decision = 'accept') {
  const pending = (await a.get(`${base}/team`)).body.data.requests.find(
    (item: { status: string }) => item.status === 'pending',
  );
  return change(
    a,
    `${base}/team/requests/${pending.id}`,
    { expectedVersion: (await latest(base)).version, decision },
    'patch',
  );
}
describe('PM 승인·담당·종료·동료 평가', () => {
  it('메인 난이도는 하위 최고값으로 계산하며 리프를 중복 계산하지 않는다', async () => {
    const { base } = await sharedProject();
    let current = await add(a, base, '메인', null, 3);
    const mainId = current.tasks[0].id;
    current = await add(a, base, '서브', mainId, 2);
    expect(current.tasks[0].weight).toBe(2);
    current = (
      await change(
        a,
        `${base}/tasks/${current.tasks[1].id}`,
        { weight: 3, expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    expect(current.tasks[0].weight).toBe(3);
    current = (
      await change(
        a,
        `${base}/tasks/${mainId}`,
        { weight: 1, expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    expect(current.tasks[0].weight).toBe(3);
    expect(current.stats.progress).toBe(0);
  });
  it('팀원 완료 요청은 승인 전 상태·진행률을 유지하고 PM만 수락하며 완료 변경도 검토한다', async () => {
    const { base } = await sharedProject();
    let current = await add(a, base, '승인할 일');
    const id = current.tasks[0].id;
    const queued = await change(
      b,
      `${base}/tasks/${id}`,
      { status: 'DONE', expectedVersion: current.version },
      'patch',
    );
    expect(queued.status).toBe(200);
    expect(queued.body.data.tasks[0].status).toBe('TODO');
    expect(queued.body.data.stats.progress).toBe(0);
    let pending = (await b.get(`${base}/team`)).body.data.requests[0];
    expect(pending.kind).toBe('change');
    expect(pending.payload.status).toBe('DONE');
    expect(pending.fingerprint).toBeUndefined();
    expect(
      (
        await change(
          c,
          `${base}/team/requests/${pending.id}`,
          { expectedVersion: queued.body.data.version, decision: 'accept' },
          'patch',
        )
      ).status,
    ).toBe(403);
    current = (await decide(base)).body.data;
    expect(current.tasks[0].status).toBe('DONE');
    expect(current.stats.progress).toBe(100);
    expect(
      (
        await change(
          b,
          `${base}/tasks/${id}`,
          {
            title: '팀원 수정 요청',
            status: 'TODO',
            expectedVersion: current.version,
          },
          'patch',
        )
      ).status,
    ).toBe(200);
    expect((await latest(base)).tasks[0].title).toBe('승인할 일');
    current = (await decide(base, 'reject')).body.data;
    expect(current.tasks[0].status).toBe('DONE');
    current = (
      await change(
        a,
        `${base}/tasks/${id}`,
        { title: 'PM 직접 수정', expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    expect(current.tasks[0].title).toBe('PM 직접 수정');
    expect(
      (
        await change(
          b,
          `${base}/tasks/${id}`,
          { expectedVersion: current.version },
          'delete',
        )
      ).status,
    ).toBe(200);
    pending = (await a.get(`${base}/team`)).body.data.requests.find(
      (item: { status: string }) => item.status === 'pending',
    );
    expect(pending.kind).toBe('delete');
    expect(pending.payload).toEqual({});
    expect((await latest(base)).tasks).toHaveLength(1);
    current = (await decide(base)).body.data;
    expect(current.tasks).toHaveLength(0);
  });
  it('완료 메인에 하위를 추가할 때도 팀원의 구조 변경은 승인 전 저장하지 않는다', async () => {
    const { base } = await sharedProject();
    let current = await add(a, base, '완료 메인');
    const id = current.tasks[0].id;
    current = (
      await change(
        a,
        `${base}/tasks/${id}`,
        { status: 'DONE', expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    const queued = await change(b, `${base}/tasks`, {
      title: '추가 요청 하위',
      parentId: id,
      expectedVersion: current.version,
    });
    expect(queued.status).toBe(200);
    expect(queued.body.data.tasks).toHaveLength(1);
    expect(queued.body.data.tasks[0].status).toBe('DONE');
    const accepted = await decide(base);
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.tasks).toHaveLength(2);
    expect(accepted.body.data.tasks[0].status).toBe('TODO');
  });
  it('담당 지원·중복 방지·PM 지정·오래된 요청 거절과 취소를 검사한다', async () => {
    const { base } = await sharedProject();
    let current = await add(a, base, '메인 범위');
    const rootId = current.tasks[0].id;
    expect(
      (
        await change(b, `${base}/team/tasks/${rootId}/claim`, {
          expectedVersion: current.version,
        })
      ).status,
    ).toBe(400);
    current = await add(a, base, '담당할 일', rootId);
    const id = current.tasks[1].id;
    expect(
      (
        await change(b, `${base}/team/tasks/${id}/claim`, {
          expectedVersion: current.version,
        })
      ).status,
    ).toBe(200);
    current = await latest(base);
    expect(
      (
        await change(b, `${base}/team/tasks/${id}/claim`, {
          expectedVersion: current.version,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await change(
          b,
          `${base}/team/tasks/${id}/assignee`,
          {
            expectedVersion: current.version,
            userId: (await User.findOne({ handle: 'social_member' }))!.id,
          },
          'patch',
        )
      ).status,
    ).toBe(403);
    const memberId = (await User.findOne({ handle: 'social_member' }))!.id;
    current = (
      await change(
        a,
        `${base}/team/tasks/${id}/assignee`,
        { expectedVersion: current.version, userId: memberId },
        'patch',
      )
    ).body.data;
    expect(current.tasks[1].assigneeId).toBe(memberId);
    expect((await decide(base)).status).toBe(409);
    expect((await decide(base, 'reject')).status).toBe(200);
    current = await latest(base);
    expect(
      (
        await change(c, `${base}/team/tasks/${id}/claim`, {
          expectedVersion: current.version,
        })
      ).status,
    ).toBe(409);
    current = (
      await change(
        a,
        `${base}/team/tasks/${id}/assignee`,
        { expectedVersion: current.version, userId: null },
        'patch',
      )
    ).body.data;
    expect(
      (
        await change(b, `${base}/team/tasks/${id}/claim`, {
          expectedVersion: current.version,
        })
      ).status,
    ).toBe(200);
    current = await latest(base);
    expect(
      (
        await change(
          a,
          `${base}/tasks/${id}`,
          {
            description: '지원 후 설명 보완',
            expectedVersion: current.version,
          },
          'patch',
        )
      ).status,
    ).toBe(200);
    current = (await decide(base)).body.data;
    expect(current.tasks[1].assigneeId).toBe(memberId);
    expect(current.tasks[0].assigneeId).toBeNull();
  });
  it('PM 양도는 한 명만 유지하며 새 PM이 추방하면 접근·담당·대기 요청을 해제한다', async () => {
    const { base } = await sharedProject();
    let current = await add(a, base, '양도 메인');
    current = await add(a, base, '양도 후 유지할 일', current.tasks[0].id);
    const taskId = current.tasks[1].id;
    const ownerId = (await User.findOne({ handle: 'social_owner' }))!.id;
    const memberId = (await User.findOne({ handle: 'social_member' }))!.id;
    current = (
      await change(
        a,
        `${base}/team/tasks/${taskId}/assignee`,
        { expectedVersion: current.version, userId: ownerId },
        'patch',
      )
    ).body.data;
    const transfer = await change(a, `${base}/team/transfer`, {
      expectedVersion: current.version,
      userId: memberId,
    });
    expect(transfer.status).toBe(200);
    current = transfer.body.data;
    expect(current.pmId).toBe(memberId);
    expect((await a.get(`${base}/collaboration`)).body.data.role).toBe(
      'member',
    );
    expect(
      (
        await change(
          a,
          `${base}/team/members/${memberId}`,
          { expectedVersion: current.version },
          'delete',
        )
      ).status,
    ).toBe(403);
    const kicked = await change(
      b,
      `${base}/team/members/${ownerId}`,
      { expectedVersion: current.version },
      'delete',
    );
    expect(kicked.status).toBe(200);
    expect(kicked.body.data.tasks[1].assigneeId).toBeNull();
    expect((await a.get(base)).status).toBe(404);
    expect(
      (
        await change(
          a,
          `${base}/tasks/${taskId}`,
          { status: 'DONE', expectedVersion: kicked.body.data.version },
          'patch',
        )
      ).status,
    ).toBe(404);
    expect((await b.get(base)).status).toBe(200);
  });
  it('종료 전 요청을 처리하고 종료 후 작업·PM·초대를 잠그며 참여자만 한 번씩 평가한다', async () => {
    const { base, current } = await sharedProject();
    const memberId = (await User.findOne({ handle: 'social_member' }))!.id;
    const ownerId = (await User.findOne({ handle: 'social_owner' }))!.id;
    expect(
      (
        await change(a, `${base}/team/reviews`, {
          targetId: memberId,
          scores: [10, 10, 10, 10, 10, 10],
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await change(b, `${base}/team/complete`, {
          expectedVersion: current.version,
          confirmed: true,
        })
      ).status,
    ).toBe(403);
    const ended = await change(a, `${base}/team/complete`, {
      expectedVersion: current.version,
      confirmed: true,
    });
    expect(ended.status).toBe(200);
    expect(ended.body.data.status).toBe('completed');
    const v = ended.body.data.version;
    expect(
      (await change(a, base, { expectedVersion: v, status: 'active' }, 'patch'))
        .status,
    ).toBe(409);
    expect(
      (
        await change(a, `${base}/tasks`, {
          expectedVersion: v,
          title: '종료 후 추가',
          parentId: null,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await change(a, `${base}/team/transfer`, {
          expectedVersion: v,
          userId: memberId,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await change(a, `${base}/collaboration/invitations`, {
          handle: 'social_member',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await change(a, `${base}/team/reviews`, {
          targetId: ownerId,
          scores: [10, 10, 10, 10, 10, 10],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await change(a, `${base}/team/reviews`, {
          targetId: memberId,
          scores: [0, 10, 10, 10, 10, 10],
        })
      ).status,
    ).toBe(400);
    const results = await Promise.all([
      change(a, `${base}/team/reviews`, {
        targetId: memberId,
        scores: [10, 10, 10, 10, 10, 10],
      }),
      change(a, `${base}/team/reviews`, {
        targetId: memberId,
        scores: [1, 1, 1, 1, 1, 1],
      }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    const reputation = (
      await b.get(`${base}/collaboration`)
    ).body.data.members.find(
      (person: { id: string }) => person.id === memberId,
    );
    expect(reputation.battery).toBeNull();
    expect(reputation.reviewCount).toBe(0);
    expect((await b.get('/api/social/reputation')).body.data).toEqual({
      battery: null,
      reviewCount: 0,
      reviewerCount: 0,
    });
    expect(
      (
        await change(b, `${base}/team/reviews`, {
          targetId: ownerId,
          scores: [7, 7, 7, 7, 7, 7],
        })
      ).status,
    ).toBe(201);
    expect((await b.get('/api/social/reputation')).body.data.reviewCount).toBe(
      0,
    );
    const thirdId = (await User.findOne({ handle: 'social_stranger' }))!.id;
    for (const [agent, targetId] of [
      [a, thirdId],
      [b, thirdId],
      [c, ownerId],
    ] as const)
      expect(
        (
          await change(agent, `${base}/team/reviews`, {
            targetId,
            scores: [5, 5, 5, 5, 5, 5],
          })
        ).status,
      ).toBe(201);
    expect((await b.get('/api/social/reputation')).body.data.reviewCount).toBe(
      0,
    );
    expect(
      (
        await change(c, `${base}/team/reviews`, {
          targetId: memberId,
          scores: [10, 10, 10, 10, 10, 10],
        })
      ).status,
    ).toBe(201);
    const published = (
      await b.get(`${base}/collaboration`)
    ).body.data.members.find(
      (person: { id: string }) => person.id === memberId,
    );
    expect([50, 100]).toContain(published.battery);
    expect(published.reviewCount).toBe(2);
    expect(
      (await a.get('/api/projects?status=completed')).body.data.some(
        (p: { id: string }) => p.id === ended.body.data.id,
      ),
    ).toBe(true);
  });
});
describe('개인 프로젝트 메모·동료 개인 메시지', () => {
  it('내 배터리는 평가 건수와 중복을 제외한 평가자 수를 구분한다', async () => {
    const owner = (await User.findOne({ handle: 'social_owner' }))!;
    const member = (await User.findOne({ handle: 'social_member' }))!;
    const stranger = (await User.findOne({ handle: 'social_stranger' }))!;
    await PeerReview.deleteMany({ targetId: owner._id });
    const projects = await Promise.all(
      [member, member, stranger].map(async (reviewer) => {
        const project = await Project.create({
          title: '평가 완료 프로젝트',
          ownerId: owner._id,
          memberIds: [reviewer._id],
          status: 'completed',
          completedAt: new Date(),
          reviewParticipantIds: [owner._id, reviewer._id],
        });
        await PeerReview.create({
          projectId: project._id,
          reviewerId: owner._id,
          targetId: reviewer._id,
          scores: [5, 5, 5, 5, 5, 5],
        });
        return project;
      }),
    );
    await PeerReview.insertMany([
      {
        projectId: projects[0]!._id,
        reviewerId: member._id,
        targetId: owner._id,
        scores: [10, 10, 10, 10, 10, 10],
      },
      {
        projectId: projects[1]!._id,
        reviewerId: member._id,
        targetId: owner._id,
        scores: [1, 1, 1, 1, 1, 1],
      },
      {
        projectId: projects[2]!._id,
        reviewerId: stranger._id,
        targetId: owner._id,
        scores: [10, 10, 10, 10, 10, 10],
      },
    ]);
    const result = await a.get('/api/social/reputation');
    expect(result.status).toBe(200);
    expect(result.body.data).toEqual({
      battery: 67,
      reviewCount: 3,
      reviewerCount: 2,
    });
    expect((await request(app).get('/api/social/reputation')).status).toBe(401);
  });
  it('한글 20자 제한과 계정별 비공개 저장을 서버에서 검사한다', async () => {
    const { base } = await sharedProject();
    const id = base.split('/').at(-1)!;
    const note = '가'.repeat(20);
    expect(
      (await change(a, `/api/social/notes/${id}`, { note }, 'patch')).status,
    ).toBe(200);
    expect(
      (
        await change(
          a,
          `/api/social/notes/${id}`,
          { note: note + '나' },
          'patch',
        )
      ).status,
    ).toBe(400);
    expect((await b.get('/api/social/notes')).body.data).not.toContainEqual({
      projectId: id,
      note,
    });
    expect((await a.get('/api/social/notes')).body.data).toContainEqual({
      projectId: id,
      note,
    });
    expect(
      (await a.patch(`/api/social/notes/${id}`).send({ note: 'CSRF 없음' }))
        .status,
    ).toBe(403);
  });
  it('수락한 동료 사이에만 전송·조회하고 50개 단위 과거 메시지를 조회한다', async () => {
    const memberId = (await User.findOne({ handle: 'social_member' }))!.id;
    const ownerId = (await User.findOne({ handle: 'social_owner' }))!.id;
    const path = `/api/social/messages/${memberId}`;
    expect((await change(a, path, { text: '동료 전 메시지' })).status).toBe(
      403,
    );
    await Friendship.create({
      pairKey: [ownerId, memberId].sort().join(':'),
      requesterId: ownerId,
      recipientId: memberId,
      status: 'accepted',
    });
    expect((await change(a, path, { text: '협업 메시지' })).status).toBe(201);
    expect(
      (await b.get(`/api/social/messages/${ownerId}`)).body.data[0].text,
    ).toBe('협업 메시지');
    expect((await c.get(path)).status).toBe(403);
    expect((await change(a, path, { text: ' '.repeat(3) })).status).toBe(400);
    expect((await change(a, path, { text: '가'.repeat(1001) })).status).toBe(
      400,
    );
    await Message.insertMany(
      Array.from({ length: 60 }, (_, index) => ({
        senderId: ownerId,
        recipientId: memberId,
        text: `이전 대화 ${index}`,
      })),
    );
    const last = (await a.get(path)).body.data;
    expect(last).toHaveLength(50);
    expect(
      (await a.get(`${path}?before=${last[0].id}`)).body.data,
    ).toHaveLength(11);
  });
});
