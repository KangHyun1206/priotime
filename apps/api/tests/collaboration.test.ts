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

describe('아이디·친구·프로젝트 참여 권한', () => {
  it('정확한 공개 아이디로만 검색하고 이메일·해시를 노출하지 않는다', async () => {
    const result = await a.get('/api/social/users?handle=SOCIAL_MEMBER');
    expect(result.status).toBe(200);
    expect(result.body.data).toHaveLength(1);
    expect(result.body.data[0]).toEqual({
      id: expect.any(String),
      displayName: 'social_member',
      handle: 'social_member',
    });
    expect(
      (await a.get('/api/social/users?handle=social')).body.data,
    ).toHaveLength(0);
    expect(
      (await request(app).get('/api/social/users?handle=social_member')).status,
    ).toBe(401);
    expect(
      (
        await change(
          a,
          '/api/social/profile',
          { handle: 'social_member' },
          'patch',
        )
      ).status,
    ).toBe(409);
    expect(
      (await change(a, '/api/social/profile', { handle: 'new_owner' }, 'patch'))
        .body.data.handle,
    ).toBe('new_owner');
    expect(
      (
        await change(
          a,
          '/api/social/profile',
          { handle: 'social_owner' },
          'patch',
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await change(
          a,
          '/api/social/profile',
          { handle: `u_${'a'.repeat(24)}` },
          'patch',
        )
      ).status,
    ).toBe(400);
  });
  it('기존 아이디 없는 계정도 기본 아이디 검색과 변경을 지원한다', async () => {
    const legacy = await User.create({
      email: 'legacy@example.com',
      displayName: '이전 계정',
      passwordHash: 'test-only',
    });
    await User.updateOne({ _id: legacy.id }, { $unset: { handle: 1 } });
    const result = await a.get(`/api/social/users?handle=u_${legacy.id}`);
    expect(result.body.data[0].displayName).toBe('이전 계정');
  });
  it('친구 요청은 상대만 수락·거절하며 친구가 되어도 프로젝트에 자동 접근하지 못한다', async () => {
    expect(
      (await change(a, '/api/social/friends', { handle: 'social_owner' }))
        .status,
    ).toBe(400);
    expect(
      (await change(a, '/api/social/friends', { handle: 'social_member' }))
        .status,
    ).toBe(201);
    const pending = (await b.get('/api/social/friends')).body.data[0] as {
      id: string;
      direction: string;
    };
    expect(pending.direction).toBe('incoming');
    expect(
      (
        await change(
          c,
          `/api/social/friends/${pending.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await change(
          a,
          `/api/social/friends/${pending.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await change(
          b,
          `/api/social/friends/${pending.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(200);
    expect((await a.get('/api/social/friends')).body.data[0].status).toBe(
      'accepted',
    );
    expect(
      (await change(b, '/api/social/friends', { handle: 'social_owner' }))
        .status,
    ).toBe(409);
    const created = await project();
    expect((await b.get(`/api/projects/${created.id}`)).status).toBe(404);
    expect((await c.get('/api/social/friends')).body.data).toHaveLength(0);
  });
  it('초대 수락 후 함께 수정하되 소유자 권한·낙관적 충돌·타인 차단을 유지한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    expect(
      (
        await change(a, `${base}/collaboration/invitations`, {
          handle: 'social_member',
        })
      ).status,
    ).toBe(201);
    const invitation = (await b.get('/api/social/invitations')).body.data.find(
      (item: { projectId: string }) => item.projectId === created.id,
    ) as { id: string };
    expect((await b.get(base)).status).toBe(404);
    expect(
      (
        await change(
          c,
          `/api/social/invitations/${invitation.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await change(
          b,
          `/api/social/invitations/${invitation.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(200);
    expect((await b.get(`${base}/collaboration`)).body.data.role).toBe(
      'member',
    );
    expect(
      (await b.get('/api/projects')).body.data.some(
        (p: { id: string }) => p.id === created.id,
      ),
    ).toBe(true);
    const current = (await b.get(base)).body.data as { version: number };
    expect(current.version).toBeGreaterThan(created.version);
    expect(
      (
        await change(
          b,
          base,
          { title: '참여자가 수정', expectedVersion: current.version },
          'patch',
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await change(
          a,
          base,
          { description: '오래된 버전', expectedVersion: current.version },
          'patch',
        )
      ).status,
    ).toBe(409);
    const version = (await a.get(base)).body.data.version as number;
    expect(
      (
        await change(
          b,
          base,
          { status: 'archived', expectedVersion: version },
          'patch',
        )
      ).status,
    ).toBe(403);
    expect(
      (await change(b, base, { expectedVersion: version }, 'delete')).status,
    ).toBe(403);
    expect(
      (
        await change(b, `${base}/collaboration/invitations`, {
          handle: 'social_stranger',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await change(b, `${base}/tasks`, {
          title: '참여자의 작업',
          parentId: null,
          expectedVersion: version,
        })
      ).status,
    ).toBe(201);
    expect((await c.get(base)).status).toBe(404);
    expect(
      (
        await change(c, `${base}/tasks`, {
          title: '무단 작업',
          parentId: null,
          expectedVersion: version,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await change(
          b,
          `/api/social/invitations/${invitation.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(404);
  });
  it('거절·취소·만료된 초대와 CSRF 누락은 참여 권한을 만들지 않는다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    await change(a, `${base}/collaboration/invitations`, {
      handle: 'social_stranger',
    });
    let invite = await Invitation.findOne({ projectId: created.id });
    expect(
      (
        await change(
          c,
          `/api/social/invitations/${invite!.id}`,
          { accept: false },
          'patch',
        )
      ).status,
    ).toBe(200);
    expect((await c.get(base)).status).toBe(404);
    await change(a, `${base}/collaboration/invitations`, {
      handle: 'social_stranger',
    });
    invite = await Invitation.findOne({ projectId: created.id });
    await Invitation.updateOne(
      { _id: invite!.id },
      { $set: { expiresAt: new Date(0) } },
    );
    expect(
      (
        await change(
          c,
          `/api/social/invitations/${invite!.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(404);
    await change(a, `${base}/collaboration/invitations`, {
      handle: 'social_stranger',
    });
    expect(
      (
        await change(
          a,
          `${base}/collaboration/invitations/${invite!.id}`,
          {},
          'delete',
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await change(
          c,
          `/api/social/invitations/${invite!.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await a
          .post(`${base}/collaboration/invitations`)
          .set('Origin', origin)
          .send({ handle: 'social_member' })
      ).status,
    ).toBe(403);
    expect((await Project.findById(created.id))?.memberIds).toHaveLength(0);
  });
});

describe('메인 작업의 AI 하위 생성·검토·승인', () => {
  it('승인 전 미저장, 수정 승인 일괄 저장, 리뷰 무수정, 중복·3단계·버전 충돌을 검사한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    const initial = await change(a, `${base}/tasks`, {
      title: '메인 구현',
      parentId: null,
      expectedVersion: created.version,
    });
    const main = initial.body.data.tasks[0] as { id: string };
    const version = initial.body.data.version as number;
    const ai = `${base}/tasks/${main.id}/ai`;
    expect(
      (await change(c, ai, { mode: 'generate', expectedVersion: version }))
        .status,
    ).toBe(404);
    expect(
      (await change(a, ai, { mode: 'review', expectedVersion: version }))
        .status,
    ).toBe(400);
    const generated = await change(a, ai, {
      mode: 'generate',
      expectedVersion: version,
    });
    expect(generated.status).toBe(200);
    expect(generated.body.data.suggestions).toHaveLength(2);
    expect((await a.get(base)).body.data.tasks).toHaveLength(1);
    const tasks = generated.body.data.suggestions as {
      title: string;
      description: string;
      weight: number;
    }[];
    tasks[0]!.title = '사용자가 검토한 완료 기준';
    const saved = await change(a, `${base}/tasks/${main.id}/subtasks`, {
      expectedVersion: version,
      tasks,
    });
    expect(saved.status).toBe(201);
    expect(saved.body.data.tasks).toHaveLength(3);
    expect(saved.body.data.tasks[1]).toMatchObject({
      title: tasks[0]!.title,
      parentId: main.id,
      status: 'TODO',
      source: 'ai',
      dueDate: null,
    });
    const latest = saved.body.data.version as number;
    expect(
      (
        await change(a, `${base}/tasks/${main.id}/subtasks`, {
          expectedVersion: version,
          tasks,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await change(a, `${base}/tasks/${main.id}/subtasks`, {
          expectedVersion: latest,
          tasks,
        })
      ).status,
    ).toBe(400);
    const reviewed = await change(a, ai, {
      mode: 'review',
      expectedVersion: latest,
    });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.data.review.issues[0].taskId).toBe(
      saved.body.data.tasks[1].id,
    );
    expect((await a.get(base)).body.data.version).toBe(latest);
    const childId = saved.body.data.tasks[1].id as string;
    expect(
      (
        await change(a, `${base}/tasks/${childId}/ai`, {
          mode: 'generate',
          expectedVersion: latest,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await change(a, `${base}/tasks/${childId}/subtasks`, {
          tasks: [tasks[0]!],
          expectedVersion: latest,
        })
      ).status,
    ).toBe(404);
    const failed = await change(a, ai, {
      mode: 'review',
      instruction: '[실패]',
      expectedVersion: latest,
    });
    expect(failed.status).toBe(503);
    expect((await a.get(base)).body.data.tasks).toHaveLength(3);
  });
});

describe('기존 프로젝트 전체 AI 재계획', () => {
  const instruction =
    '기존 범위를 새 방향에 맞게 수정하고 제외할 작업은 제외해주세요.';
  it('제안은 미저장이고 승인한 변경만 같은 프로젝트에 적용하며 완료 이력을 보존한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    let current = (await a.get(base)).body.data;
    for (const title of ['기존 구현', '제외할 작업', '보존할 완료 작업']) {
      const response = await change(a, `${base}/tasks`, {
        title,
        parentId: null,
        expectedVersion: current.version,
      });
      expect(response.status).toBe(201);
      current = response.body.data;
    }
    const doneId = current.tasks[2].id;
    current = (
      await change(
        a,
        `${base}/tasks/${doneId}`,
        { status: 'DONE', expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    const before = await Project.findById(created.id).lean();
    const done = current.tasks.find(
      (task: { id: string }) => task.id === doneId,
    );
    const generated = await change(a, `${base}/ai/replan`, {
      instruction,
      expectedVersion: current.version,
    });
    expect(generated.status).toBe(200);
    expect((await a.get(base)).body.data).toEqual(current);
    expect(await Project.countDocuments({ _id: created.id })).toBe(1);
    const proposed = generated.body.data;
    proposed.changes[0].title = '검토 후 수정한 범위';
    const applied = await change(a, `${base}/ai/replan/apply`, {
      expectedVersion: current.version,
      project: proposed.project,
      changes: proposed.changes,
    });
    expect(applied.status).toBe(200);
    const next = applied.body.data;
    expect(next.id).toBe(created.id);
    expect(next.title).toBe('방향을 전환한 프로젝트');
    expect(next.version).toBe(current.version + 1);
    expect(
      next.tasks.find((task: { id: string }) => task.id === doneId),
    ).toEqual(done);
    expect(
      next.tasks.find(
        (task: { id: string }) => task.id === current.tasks[0].id,
      ),
    ).toMatchObject({
      title: '검토 후 수정한 범위',
      source: 'manual',
      status: 'TODO',
    });
    expect(
      next.tasks.some(
        (task: { title: string }) => task.title === '제외할 작업',
      ),
    ).toBe(false);
    const main = next.tasks.find(
      (task: { title: string }) => task.title === '새 방향 핵심 기능',
    );
    expect(
      next.tasks.find(
        (task: { title: string }) => task.title === '새 방향 시나리오 확인',
      ),
    ).toMatchObject({ parentId: main.id, source: 'ai', status: 'TODO' });
    const after = await Project.findById(created.id).lean();
    expect(after!.tasks.find((task) => task.id === doneId)).toEqual(
      before!.tasks.find((task) => task.id === doneId),
    );
    expect(after!.ownerId).toEqual(before!.ownerId);
    expect(after!.memberIds).toEqual(before!.memberIds);
    expect(
      after!.tasks.find((task) => task.title === '제외할 작업')!.deletedAt,
    ).toBeInstanceOf(Date);
    expect(
      (
        await change(a, `${base}/ai/replan/apply`, {
          expectedVersion: current.version,
          changes: proposed.changes,
        })
      ).status,
    ).toBe(409);
  });
  it('작업 없는 기존 프로젝트에도 생성하고 일부 선택과 프로젝트 정보 유지를 지원한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    const generated = await change(a, `${base}/ai/replan`, {
      instruction,
      expectedVersion: created.version,
    });
    expect(generated.status).toBe(200);
    const changes = generated.body.data.changes;
    const invalid = await change(a, `${base}/ai/replan/apply`, {
      expectedVersion: created.version,
      changes: [changes[1]],
    });
    expect(invalid.status).toBe(400);
    expect((await a.get(base)).body.data.tasks).toEqual([]);
    const applied = await change(a, `${base}/ai/replan/apply`, {
      expectedVersion: created.version,
      changes: [changes[0]],
    });
    expect(applied.status).toBe(200);
    expect(applied.body.data.title).toBe('함께 만드는 프로젝트');
    expect(applied.body.data.tasks).toHaveLength(1);
  });
  it('완료 작업의 변경과 다른 프로젝트 참조·상태 주입을 원자적으로 거부한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    let current = (
      await change(a, `${base}/tasks`, {
        title: '완료 보존',
        parentId: null,
        expectedVersion: created.version,
      })
    ).body.data;
    const taskId = current.tasks[0].id;
    current = (
      await change(
        a,
        `${base}/tasks/${taskId}`,
        { status: 'DONE', expectedVersion: current.version },
        'patch',
      )
    ).body.data;
    for (const changes of [
      [{ action: 'remove', taskId, reason: '제외' }],
      [
        {
          action: 'remove',
          taskId: '00000000-0000-4000-8000-000000000000',
          reason: '잘못된 참조',
        },
      ],
      [
        {
          action: 'update',
          taskId,
          title: '덮어쓰기',
          description: '',
          weight: 1,
          dueDate: null,
          status: 'TODO',
          reason: '임의 변경',
        },
      ],
    ]) {
      expect(
        (
          await change(a, `${base}/ai/replan/apply`, {
            expectedVersion: current.version,
            project: {
              title: '저장되면 안 됨',
              description: '',
              dueDate: null,
            },
            changes,
          })
        ).status,
      ).toBe(400);
      expect((await a.get(base)).body.data).toEqual(current);
    }
  });
  it('인증·CSRF·소유 범위·보관 상태를 검사하고 모델 실패에도 데이터를 유지한다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    const body = { instruction, expectedVersion: created.version };
    expect(
      (await request(app).post(`${base}/ai/replan`).send(body)).status,
    ).toBe(401);
    expect(
      (await a.post(`${base}/ai/replan`).set('Origin', origin).send(body))
        .status,
    ).toBe(403);
    expect((await change(c, `${base}/ai/replan`, body)).status).toBe(404);
    expect(
      (
        await change(c, `${base}/ai/replan/apply`, {
          expectedVersion: 0,
          changes: [],
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await change(a, `${base}/ai/replan`, {
          ...body,
          instruction: '방향 변경 요청입니다. [실패]',
        })
      ).status,
    ).toBe(503);
    expect((await a.get(base)).body.data.tasks).toEqual([]);
    await change(
      a,
      base,
      { status: 'archived', expectedVersion: created.version },
      'patch',
    );
    expect(
      (
        await change(a, `${base}/ai/replan`, {
          ...body,
          expectedVersion: created.version + 1,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await change(a, `${base}/ai/replan/apply`, {
          expectedVersion: created.version + 1,
          project: { title: '수정', description: '', dueDate: null },
          changes: [],
        })
      ).status,
    ).toBe(409);
  });
  it('수락한 참여자도 기존 프로젝트를 재계획하며 외부인에게 권한을 주지 않는다', async () => {
    const created = await project();
    const base = `/api/projects/${created.id}`;
    await change(a, `${base}/collaboration/invitations`, {
      handle: 'social_member',
    });
    const invite = await Invitation.findOne({ projectId: created.id });
    expect(
      (
        await change(
          b,
          `/api/social/invitations/${invite!.id}`,
          { accept: true },
          'patch',
        )
      ).status,
    ).toBe(200);
    const current = (await b.get(base)).body.data;
    expect(
      (
        await change(b, `${base}/ai/replan`, {
          instruction,
          expectedVersion: current.version - 1,
        })
      ).status,
    ).toBe(409);
    const generated = await change(b, `${base}/ai/replan`, {
      instruction,
      expectedVersion: current.version,
    });
    expect(generated.status).toBe(200);
    expect(
      (
        await change(b, `${base}/ai/replan/apply`, {
          expectedVersion: current.version,
          changes: generated.body.data.changes,
        })
      ).status,
    ).toBe(200);
    expect((await c.get(base)).status).toBe(404);
  });
});
