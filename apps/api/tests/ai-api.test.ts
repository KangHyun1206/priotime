import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { aiPlanResultSchema, type AiPlanRequest } from '@priotime/shared';
import { createApp } from '../src/app.js';
import { User } from '../src/db/models/user.js';
import { Project } from '../src/db/models/project.js';
import { AiUsage, consumeAiQuota } from '../src/db/models/ai-usage.js';
import { hashPassword } from '../src/modules/auth/password.js';
import type { PlanProvider } from '../src/modules/ai/planner.js';

const origin = 'http://localhost:5173';
const input: AiPlanRequest = {
  idea: '개인 개발자를 위한 웹 기반 프로젝트 관리 서비스를 React로 만들고 싶습니다.',
  known: {},
  answers: [],
  round: 0,
};
const draft = {
  kind: 'draft',
  project: { title: '프로젝트 관리 서비스', description: '', dueDate: null },
  tasks: [
    {
      tempId: 'm1',
      parentTempId: null,
      title: '개발',
      description: '',
      weight: 2,
      dueDate: null,
      order: 0,
    },
    {
      tempId: 's1',
      parentTempId: 'm1',
      title: '화면 구현',
      description: '',
      weight: 1,
      dueDate: null,
      order: 0,
    },
  ],
  assumptions: ['마감일은 미정입니다.'],
};
let db: MongoMemoryServer;
let store: MongoStore;
let app: ReturnType<typeof createApp>;
let agent: ReturnType<typeof request.agent>;
let userId: string;
const provider = vi.fn<PlanProvider>();
async function change(path: string, body: object, target = agent) {
  const token = (await target.get('/api/auth/csrf')).body.data
    .csrfToken as string;
  return target
    .post(path)
    .set('Origin', origin)
    .set('X-CSRF-Token', token)
    .send(body);
}
beforeAll(async () => {
  db = await MongoMemoryServer.create({
    binary: { downloadDir: '.cache/mongodb' },
  });
  await mongoose.connect(db.getUri());
  await Promise.all([User.init(), AiUsage.init()]);
  store = MongoStore.create({ mongoUrl: db.getUri() });
  app = createApp(
    () => ({ ready: true, database: 'connected', message: '연결됨' }),
    {
      origin,
      store,
      sessionSecret: 'test-only-session-secret-at-least-32-characters',
      secureCookies: false,
    },
    { provider, dailyLimit: 2, timeoutMs: 30 },
  );
  const user = await User.create({
    email: 'ai-test@example.com',
    displayName: '테스트',
    passwordHash: await hashPassword('test-only-ai-password'),
  });
  userId = user.id;
  agent = request.agent(app);
  expect(
    (
      await change('/api/auth/login', {
        email: user.email,
        password: 'test-only-ai-password',
      })
    ).status,
  ).toBe(200);
}, 120000);
beforeEach(async () => {
  await Promise.all([Project.deleteMany({}), AiUsage.deleteMany({})]);
  provider.mockReset();
  provider.mockResolvedValue(JSON.stringify(draft));
});
afterAll(async () => {
  await store?.close();
  await mongoose.disconnect();
  await db?.stop();
});

describe('AI API — 모델 Mock + 실제 MongoDB', () => {
  it('24KB를 넘는 60개 작업 초안도 승인 후 한 문서로 저장한다', async () => {
    const tasks = Array.from({ length: 60 }, (_, index) => ({
      ...draft.tasks[0]!,
      tempId: `m${index}`,
      title: `작업 ${index + 1}`,
      description:
        '구현할 기능과 검증 방법을 구체적인 작업으로 정리합니다. '.repeat(12),
      order: index,
    }));
    provider.mockResolvedValue(JSON.stringify({ ...draft, tasks }));
    const response = await change('/api/ai/plan', input);
    expect(response.status).toBe(200);
    const payload = {
      ...response.body.data.project,
      tasks: response.body.data.tasks,
    };
    expect(Buffer.byteLength(JSON.stringify(payload), 'utf8')).toBeGreaterThan(
      24 * 1024,
    );
    const saved = await change('/api/projects', payload);
    expect(saved.status).toBe(201);
    expect(saved.body.data.tasks).toHaveLength(60);
    expect(await Project.countDocuments()).toBe(1);
    const oversized = await change('/api/projects', {
      title: '크기 초과',
      description: 'a'.repeat(530000),
    });
    expect(oversized.status).toBe(413);
    expect(await Project.countDocuments()).toBe(1);
  });
  it('AI 미설정 시 503이며 직접 프로젝트 생성은 정상 동작한다', async () => {
    const noAi = createApp(
      () => ({ ready: true, database: 'connected', message: '연결됨' }),
      {
        origin,
        store,
        sessionSecret: 'test-only-session-secret-at-least-32-characters',
        secureCookies: false,
      },
    );
    const target = request.agent(noAi);
    expect(
      (
        await change(
          '/api/auth/login',
          { email: 'ai-test@example.com', password: 'test-only-ai-password' },
          target,
        )
      ).status,
    ).toBe(200);
    const response = await change('/api/ai/plan', input, target);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('AI_UNAVAILABLE');
    expect(await AiUsage.countDocuments()).toBe(0);
    expect(
      (await change('/api/projects', { title: '직접 만든 프로젝트' }, target))
        .status,
    ).toBe(201);
    expect(provider).not.toHaveBeenCalled();
  });
  it('AI 초안은 저장하지 않으며 승인 POST에서만 원자적으로 저장한다', async () => {
    const response = await change('/api/ai/plan', input);
    expect(response.status).toBe(200);
    expect(await Project.countDocuments()).toBe(0);
    const result = aiPlanResultSchema.parse(response.body.data);
    expect(result.kind).toBe('draft');
    if (result.kind !== 'draft') return;
    const approved = await change('/api/projects', {
      ...result.project,
      title: '사용자가 수정한 제목',
      tasks: result.tasks.map((task) => ({ ...task, source: 'ai' })),
    });
    expect(approved.status).toBe(201);
    expect(await Project.countDocuments()).toBe(1);
    expect(approved.body.data.title).toBe('사용자가 수정한 제목');
    expect(approved.body.data.tasks[1].parentId).toBe(
      approved.body.data.tasks[0].id,
    );
    expect(
      approved.body.data.tasks.every(
        (task: { status: string }) => task.status === 'TODO',
      ),
    ).toBe(true);
  });
  it('추가 질문은 0~1라운드에만 허용한다', async () => {
    provider.mockResolvedValue(
      JSON.stringify({
        kind: 'follow_up',
        questions: [{ field: 'scope', question: '어디까지 구현하나요?' }],
      }),
    );
    expect((await change('/api/ai/plan', input)).body.data.kind).toBe(
      'follow_up',
    );
    const last = await change('/api/ai/plan', { ...input, round: 2 });
    expect(last.status).toBe(502);
    expect(provider).toHaveBeenCalledTimes(3);
    expect(await Project.countDocuments()).toBe(0);
  });
  it('인증·CSRF·잘못된 입력은 모델 호출 전에 차단한다', async () => {
    expect((await request(app).post('/api/ai/plan').send(input)).status).toBe(
      401,
    );
    expect(
      (await agent.post('/api/ai/plan').set('Origin', origin).send(input))
        .status,
    ).toBe(403);
    expect((await change('/api/ai/plan', { ...input, round: 3 })).status).toBe(
      400,
    );
    expect(provider).not.toHaveBeenCalled();
  });
  it('일일 제한은 사용자 단위로 DB에 저장되며 초과 요청은 호출하지 않는다', async () => {
    expect((await change('/api/ai/plan', input)).status).toBe(200);
    expect((await change('/api/ai/plan', input)).status).toBe(200);
    const response = await change('/api/ai/plan', input);
    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('AI_DAILY_LIMIT');
    expect(provider).toHaveBeenCalledTimes(2);
    expect((await AiUsage.findOne({ userId }))?.count).toBe(2);
    const otherId = new mongoose.Types.ObjectId().toHexString();
    await consumeAiQuota(otherId, 2);
    expect(await AiUsage.countDocuments()).toBe(2);
  });
  it('동시 quota 요청도 한도를 초과하지 않고 서울 날짜가 바뀌면 분리한다', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        consumeAiQuota(userId, 1, new Date('2026-11-19T15:00:00Z')),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    await consumeAiQuota(userId, 1, new Date('2026-11-20T15:00:00Z'));
    expect(await AiUsage.countDocuments({ userId })).toBe(2);
  });
  it('타임아웃·응답 오류·과부하는 DB에 프로젝트를 남기지 않는다', async () => {
    provider.mockImplementation(() => new Promise(() => {}));
    expect((await change('/api/ai/plan', input)).body.error.code).toBe(
      'AI_TIMEOUT',
    );
    provider.mockResolvedValue('malformed-private-output');
    const invalid = await change('/api/ai/plan', input);
    expect(invalid.status).toBe(502);
    expect(JSON.stringify(invalid.body)).not.toContain(
      'malformed-private-output',
    );
    expect(await Project.countDocuments()).toBe(0);
  });
});
