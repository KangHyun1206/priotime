import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import {
  projectResponseSchema,
  projectListResponseSchema,
} from '@priotime/shared';
import { createApp } from '../src/app.js';
import { User } from '../src/db/models/user.js';
import { Project } from '../src/db/models/project.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { saveProject } from '../src/modules/projects/router.js';

const origin = 'http://localhost:5173';
type Agent = ReturnType<typeof request.agent>;
let db: MongoMemoryServer;
let store: MongoStore;
let app: ReturnType<typeof createApp>;
let a: Agent;
let b: Agent;
async function change(
  agent: Agent,
  method: 'post' | 'patch' | 'delete',
  path: string,
  body: object,
) {
  const token = (await agent.get('/api/auth/csrf')).body.data
    .csrfToken as string;
  return agent[method](path)
    .set('Origin', origin)
    .set('X-CSRF-Token', token)
    .send(body);
}
async function create(tasks: object[] = []) {
  const response = await change(a, 'post', '/api/projects', {
    title: '개발 프로젝트',
    tasks,
  });
  expect(response.status).toBe(201);
  return projectResponseSchema.parse(response.body).data;
}
beforeAll(async () => {
  db = await MongoMemoryServer.create({
    binary: { downloadDir: '.cache/mongodb' },
  });
  await mongoose.connect(db.getUri());
  await User.init();
  store = MongoStore.create({ mongoUrl: db.getUri() });
  app = createApp(
    () => ({ ready: true, database: 'connected', message: '연결됨' }),
    {
      origin,
      store,
      sessionSecret: 'test-only-session-secret-at-least-32-characters',
      secureCookies: false,
    },
  );
  const passwordHash = await hashPassword('projects-test-password');
  a = request.agent(app);
  b = request.agent(app);
  for (const [index, agent] of [a, b].entries()) {
    const email = `project-${index}@example.com`;
    await User.create({ email, displayName: '테스트', passwordHash });
    expect(
      (
        await change(agent, 'post', '/api/auth/login', {
          email,
          password: 'projects-test-password',
        })
      ).status,
    ).toBe(200);
  }
}, 120000);
beforeEach(async () => {
  await Project.deleteMany({});
});
afterAll(async () => {
  await store?.close();
  await mongoose.disconnect();
  await db?.stop();
});

describe('프로젝트·태스크 실제 MongoDB API', () => {
  it('시작일 저장·구간 검증·PM 순차 배정·완료 보존·대시보드 일정을 함께 검증한다', async () => {
    const project = await create([
      { tempId: 'm', parentTempId: null, title: '메인' },
      {
        tempId: 's1',
        parentTempId: 'm',
        title: '첫째',
        order: 0,
        startDate: '2026-12-01',
        dueDate: '2026-12-03',
      },
      { tempId: 's2', parentTempId: 'm', title: '둘째', order: 1 },
      {
        tempId: 's3',
        parentTempId: 'm',
        title: '완료 보존',
        order: 2,
        startDate: '2026-11-01',
        dueDate: '2026-11-02',
      },
    ]);
    const base = `/api/projects/${project.id}`;
    const first = project.tasks.find((task) => task.title === '첫째')!;
    const done = project.tasks.find((task) => task.title === '완료 보존')!;
    expect(first.startDate).toBe('2026-12-01');
    for (const patch of [
      { startDate: '2026-12-04' },
      { dueDate: '2026-11-30' },
    ]) {
      expect(
        (
          await change(a, 'patch', `${base}/tasks/${first.id}`, {
            ...patch,
            expectedVersion: 0,
          })
        ).status,
      ).toBe(400);
    }
    expect((await a.get(base)).body.data.version).toBe(0);
    const finished = await change(a, 'patch', `${base}/tasks/${done.id}`, {
      status: 'DONE',
      expectedVersion: 0,
    });
    expect(finished.status).toBe(200);
    const member = (await b.get('/api/auth/me')).body.data.id;
    await Project.updateOne(
      { _id: project.id },
      { $addToSet: { memberIds: member } },
    );
    const input = {
      expectedVersion: 1,
      startDate: '2026-12-04',
      daysPerTask: 2,
      keepExisting: false,
    };
    expect((await change(b, 'post', base + '/schedule', input)).status).toBe(
      403,
    );
    expect(
      (
        await change(a, 'post', base + '/schedule', {
          ...input,
          expectedVersion: 0,
        })
      ).status,
    ).toBe(409);
    const result = await change(a, 'post', base + '/schedule', input);
    expect(result.status).toBe(200);
    expect(
      result.body.data.tasks.find(
        (task: { id: string }) => task.id === first.id,
      ),
    ).toMatchObject({ startDate: '2026-12-04', dueDate: '2026-12-05' });
    expect(
      result.body.data.tasks.find(
        (task: { title: string }) => task.title === '둘째',
      ),
    ).toMatchObject({ startDate: '2026-12-06', dueDate: '2026-12-07' });
    expect(
      result.body.data.tasks.find(
        (task: { id: string }) => task.id === done.id,
      ),
    ).toMatchObject({
      startDate: '2026-11-01',
      dueDate: '2026-11-02',
      status: 'DONE',
    });
    const feed = await a.get('/api/social/dashboard');
    expect(feed.status).toBe(200);
    expect(
      feed.body.data.schedule.find(
        (task: { id: string }) => task.id === first.id,
      ),
    ).toMatchObject({ startDate: '2026-12-04', dueDate: '2026-12-05' });
    expect(
      feed.body.data.schedule.some(
        (task: { id: string }) => task.id === done.id,
      ),
    ).toBe(true);
  });
  it('기존 일정과 새 가입 전 프로젝트를 그대로 읽고 역전 날짜의 생성은 저장하지 않는다', async () => {
    const project = await create([
      {
        tempId: 'old',
        parentTempId: null,
        title: '기존 작업',
        dueDate: '2026-12-05',
      },
    ]);
    expect(project.tasks[0]?.startDate).toBeNull();
    const invalid = await change(
      a,
      'post',
      `/api/projects/${project.id}/tasks`,
      {
        title: '역전',
        parentId: project.tasks[0]!.id,
        startDate: '2026-12-06',
        dueDate: '2026-12-05',
        expectedVersion: 0,
      },
    );
    expect(invalid.status).toBe(400);
    expect(
      (await a.get(`/api/projects/${project.id}`)).body.data.tasks,
    ).toHaveLength(1);
  });
  it('이미 읽은 문서가 저장 도중 경합하면 MongoDB 버전 충돌을 409로 변환한다', async () => {
    const project = await create();
    const first = await Project.findById(project.id);
    const second = await Project.findById(project.id);
    first!.title = '먼저 저장';
    second!.title = '덮어쓰기';
    await saveProject(first!);
    await expect(saveProject(second!)).rejects.toMatchObject({
      status: 409,
      code: 'VERSION_CONFLICT',
    });
    expect((await Project.findById(project.id))?.title).toBe('먼저 저장');
  });
  it('생성·조회·수정·보관·복구와 목록 분리를 지원한다', async () => {
    const project = await create();
    const path = `/api/projects/${project.id}`;
    expect(project).toMatchObject({
      version: 0,
      status: 'active',
      stats: { progress: 0 },
    });
    expect((await a.get(path)).body.data.title).toBe(project.title);
    expect(
      projectListResponseSchema.parse((await a.get('/api/projects')).body).data,
    ).toHaveLength(1);
    let result = await change(a, 'patch', path, {
      title: '수정된 프로젝트',
      dueDate: '2026-12-01',
      expectedVersion: 0,
    });
    expect(result.status).toBe(200);
    expect(result.body.data.version).toBe(1);
    expect(
      (await change(a, 'delete', path, { expectedVersion: 1 })).status,
    ).toBe(204);
    expect((await a.get('/api/projects')).body.data).toHaveLength(0);
    expect(
      (await a.get('/api/projects?status=archived')).body.data,
    ).toHaveLength(1);
    expect(
      (
        await change(a, 'post', `${path}/tasks`, {
          title: '금지',
          parentId: null,
          expectedVersion: 2,
        })
      ).status,
    ).toBe(409);
    expect(
      (await change(a, 'patch', path, { title: '금지', expectedVersion: 2 }))
        .status,
    ).toBe(409);
    result = await change(a, 'patch', path, {
      status: 'active',
      expectedVersion: 2,
    });
    expect(result.status).toBe(200);
    expect(result.body.data.version).toBe(3);
    expect((await a.get('/api/projects')).body.data[0].title).toBe(
      '수정된 프로젝트',
    );
  });
  it('서브 작업 상태·가중치·완료 시각과 부모 상태를 갱신한다', async () => {
    const project = await create();
    const path = `/api/projects/${project.id}`;
    let response = await change(a, 'post', `${path}/tasks`, {
      title: '개발',
      parentId: null,
      expectedVersion: 0,
    });
    const parentId = response.body.data.tasks[0].id as string;
    response = await change(a, 'post', `${path}/tasks`, {
      title: '화면',
      parentId,
      weight: 1,
      expectedVersion: 1,
    });
    const childId = response.body.data.tasks[1].id as string;
    response = await change(a, 'post', `${path}/tasks`, {
      title: '서버',
      parentId,
      weight: 3,
      expectedVersion: 2,
    });
    expect(response.status).toBe(201);
    response = await change(a, 'patch', `${path}/tasks/${childId}`, {
      status: 'DONE',
      dueDate: '2026-12-02',
      expectedVersion: 3,
    });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      version: 4,
      stats: { progress: 25, done: 1, todo: 1 },
    });
    expect(response.body.data.tasks[0].status).toBe('IN_PROGRESS');
    const stored = await Project.findById(project.id);
    expect(stored?.tasks[1]?.completedAt).toBeInstanceOf(Date);
    expect((await a.get(path)).body.data.stats.progress).toBe(25);
    response = await change(a, 'patch', `${path}/tasks/${childId}`, {
      weight: 3,
      expectedVersion: 4,
    });
    expect(response.body.data.stats.progress).toBe(50);
    response = await change(a, 'patch', `${path}/tasks/${parentId}`, {
      status: 'DONE',
      expectedVersion: 5,
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_PARENT_STATUS');
    response = await change(a, 'post', `${path}/tasks`, {
      title: '3단계',
      parentId: childId,
      expectedVersion: 5,
    });
    expect(response.status).toBe(400);
  });
  it('마지막 자식 삭제 후 TODO 초기화 및 메인 삭제 시 자식 soft delete', async () => {
    const project = await create([
      { tempId: 'm1', parentTempId: null, title: '메인' },
      { tempId: 's1', parentTempId: 'm1', title: '서브' },
    ]);
    const path = `/api/projects/${project.id}`;
    const [parent, child] = project.tasks;
    await change(a, 'patch', `${path}/tasks/${child!.id}`, {
      status: 'DONE',
      expectedVersion: 0,
    });
    let response = await change(a, 'delete', `${path}/tasks/${child!.id}`, {
      expectedVersion: 1,
    });
    expect(response.body.data.tasks).toHaveLength(1);
    expect(response.body.data.tasks[0].status).toBe('TODO');
    expect(response.body.data.stats.progress).toBe(0);
    response = await change(a, 'post', `${path}/tasks`, {
      title: '새 서브',
      parentId: parent!.id,
      expectedVersion: 2,
    });
    expect(response.status).toBe(201);
    response = await change(a, 'delete', `${path}/tasks/${parent!.id}`, {
      expectedVersion: 3,
    });
    expect(response.body.data.tasks).toHaveLength(0);
    const stored = await Project.findById(project.id);
    expect(stored?.tasks).toHaveLength(3);
    expect(stored?.tasks.every((task) => task.deletedAt !== null)).toBe(true);
    expect(
      (
        await change(a, 'delete', `${path}/tasks/${parent!.id}`, {
          expectedVersion: 4,
        })
      ).status,
    ).toBe(200);
  });
  it('계정 간 목록 누출·조회·수정·보관·태스크 접근을 차단한다', async () => {
    const project = await create([
      { tempId: 'm1', parentTempId: null, title: '비공개' },
    ]);
    const path = `/api/projects/${project.id}`;
    expect((await b.get('/api/projects')).body.data).toEqual([]);
    expect((await b.get(path)).status).toBe(404);
    for (const [method, target, body] of [
      ['patch', path, { title: '침입', expectedVersion: 0 }],
      ['delete', path, { expectedVersion: 0 }],
      [
        'post',
        `${path}/tasks`,
        { title: '침입', parentId: null, expectedVersion: 0 },
      ],
      [
        'patch',
        `${path}/tasks/${project.tasks[0]!.id}`,
        { status: 'DONE', expectedVersion: 0 },
      ],
      [
        'delete',
        `${path}/tasks/${project.tasks[0]!.id}`,
        { expectedVersion: 0 },
      ],
    ] as const)
      expect((await change(b, method, target, body)).status).toBe(404);
    expect((await a.get(path)).body.data.version).toBe(0);
  });
  it('동일 version의 동시 수정은 하나만 저장하고 후행 요청은 409다', async () => {
    const project = await create();
    const path = `/api/projects/${project.id}`;
    const responses = await Promise.all([
      change(a, 'patch', path, { title: '변경 A', expectedVersion: 0 }),
      change(a, 'patch', path, { title: '변경 B', expectedVersion: 0 }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    expect(
      responses.find((response) => response.status === 409)?.body.error.code,
    ).toBe('VERSION_CONFLICT');
    expect((await a.get(path)).body.data.version).toBe(1);
    expect(
      (
        await change(a, 'patch', path, {
          title: project.title,
          expectedVersion: 0,
        })
      ).status,
    ).toBe(409);
  });
  it('일괄 생성 검증 실패 시 프로젝트를 저장하지 않고 보호 필드를 신뢰하지 않는다', async () => {
    const invalid = await change(a, 'post', '/api/projects', {
      title: '실패',
      tasks: [{ tempId: 's1', parentTempId: 'missing', title: '오류' }],
    });
    expect(invalid.status).toBe(400);
    expect(await Project.countDocuments()).toBe(0);
    const response = await change(a, 'post', '/api/projects', {
      title: '정상',
      ownerId: new mongoose.Types.ObjectId().toHexString(),
      status: 'archived',
      version: 999,
    });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe('active');
    expect(response.body.data.version).toBe(0);
    expect((await a.get('/api/projects')).body.data).toHaveLength(1);
    expect((await a.get('/api/projects?status=bad')).status).toBe(400);
  });
  it('삭제 이력 포함 200개 제한·유효 날짜·버전·CSRF를 검사한다', async () => {
    const project = await create(
      Array.from({ length: 200 }, (_, index) => ({
        tempId: `t${index}`,
        parentTempId: null,
        title: '작업',
      })),
    );
    const path = `/api/projects/${project.id}`;
    expect(
      (
        await change(a, 'post', `${path}/tasks`, {
          title: '201번째',
          parentId: null,
          expectedVersion: 0,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await change(a, 'patch', path, {
          dueDate: '2026-02-29',
          expectedVersion: 0,
        })
      ).status,
    ).toBe(400);
    expect((await change(a, 'patch', path, { title: '버전없음' })).status).toBe(
      400,
    );
    expect(
      (
        await a
          .patch(path)
          .set('Origin', origin)
          .send({ title: 'CSRF없음', expectedVersion: 0 })
      ).status,
    ).toBe(403);
    expect((await a.get(path)).body.data.version).toBe(0);
  });
});
