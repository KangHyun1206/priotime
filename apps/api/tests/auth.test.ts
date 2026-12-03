import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/db/models/user.js';
import { Project } from '../src/db/models/project.js';
import { findOwnedProject } from '../src/modules/auth/ownership.js';
import { hash } from 'bcryptjs';

const origin = 'http://localhost:5173';
let db: MongoMemoryServer;
let store: MongoStore;
let app: ReturnType<typeof createApp>;
const password = 'test-only-password-123';
const person = {
  email: 'auth-a@example.com',
  displayName: '테스트 사용자',
  password,
};
type Agent = ReturnType<typeof request.agent>;
async function csrf(agent: Agent) {
  const response = await agent.get('/api/auth/csrf');
  expect(response.status).toBe(200);
  return response.body.data.csrfToken as string;
}
async function post(agent: Agent, path: string, data: object, token?: string) {
  const currentToken = token ?? (await csrf(agent));
  return agent
    .post(path)
    .set('Origin', origin)
    .set('X-CSRF-Token', currentToken)
    .send(data);
}

beforeAll(async () => {
  db = await MongoMemoryServer.create({
    binary: { downloadDir: '.cache/mongodb' },
  });
  await mongoose.connect(db.getUri());
  await User.init();
  store = MongoStore.create({
    mongoUrl: db.getUri(),
    collectionName: 'test_sessions',
  });
  app = createApp(
    () => ({ ready: true, database: 'connected', message: '연결됨' }),
    {
      origin,
      sessionSecret: 'test-only-session-secret-at-least-32-characters',
      store,
      secureCookies: false,
    },
  );
}, 120000);
afterAll(async () => {
  await store?.close();
  await mongoose.disconnect();
  await db?.stop();
});

describe('실제 MongoDB 인증 및 세션', () => {
  it.each(['bcrypt', 'legacy'] as const)(
    '기존 %s 계정은 짧은 암호로 로그인하고 scrypt로 전환하며 기존 ID를 유지한다',
    async (format) => {
      const email = `old-${format}@example.com`;
      const oldPassword = '1234';
      const { insertedId } = await User.collection.insertOne({
        email,
        name: '기존 사용자',
        ...(format === 'bcrypt'
          ? { passwordHash: await hash(oldPassword, 10) }
          : { password: oldPassword }),
      });
      const agent = request.agent(app);
      const invalid = await post(agent, '/api/auth/login', {
        email,
        password: 'wrong',
      });
      expect(invalid.status).toBe(401);
      const result = await post(agent, '/api/auth/login', {
        email,
        password: oldPassword,
      });
      expect(result.status).toBe(200);
      expect(result.body.data).toMatchObject({
        id: insertedId.toHexString(),
        displayName: '기존 사용자',
      });
      expect(JSON.stringify(result.body)).not.toContain('password');
      const stored = await User.collection.findOne({ _id: insertedId });
      expect(stored?.passwordHash).toMatch(/^scrypt\$/);
      expect(stored).not.toHaveProperty('password');
      expect((await agent.get('/api/auth/me')).status).toBe(200);
      expect(
        (await post(agent, '/api/auth/login', { email, password: oldPassword }))
          .status,
      ).toBe(200);
    },
  );
  it('이름이 없는 기존 계정은 공개 이름 기본값을 사용하고 새 가입에는 짧은 암호를 허용하지 않는다', async () => {
    await User.collection.insertOne({
      email: 'old-noname@example.com',
      passwordHash: await hash('1234', 10),
    });
    const result = await post(request.agent(app), '/api/auth/login', {
      email: 'old-noname@example.com',
      password: '1234',
    });
    expect(result.status).toBe(200);
    expect(result.body.data.displayName).toBe(
      `사용자_${result.body.data.id.slice(-6)}`,
    );
    expect(
      (
        await post(request.agent(app), '/api/auth/register', {
          ...person,
          email: 'new-short@example.com',
          password: '1234',
        })
      ).status,
    ).toBe(400);
  });
  it('가입 → 로그인 → 현재 사용자 → 로그아웃 → 401', async () => {
    const agent = request.agent(app);
    const token = await csrf(agent);
    const registered = await post(agent, '/api/auth/register', person, token);
    expect(registered.status).toBe(201);
    expect(registered.body.data.email).toBe(person.email);
    expect(registered.body.data).not.toHaveProperty('passwordHash');
    const stored = await User.findOne({ email: person.email }).select(
      '+passwordHash',
    );
    expect(stored?.passwordHash).toMatch(/^scrypt\$/);
    expect(stored?.passwordHash).not.toContain(password);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    const loggedIn = await post(agent, '/api/auth/login', person, token);
    expect(loggedIn.status).toBe(200);
    const cookies = String(loggedIn.headers['set-cookie']);
    expect(cookies).toContain('HttpOnly');
    expect(cookies).toContain('SameSite=Lax');
    const expires = /Expires=([^;]+)/i.exec(cookies)?.[1];
    expect(expires).toBeDefined();
    expect(new Date(expires!).valueOf() - Date.now()).toBeGreaterThan(
      6.9 * 86400000,
    );
    expect(new Date(expires!).valueOf() - Date.now()).toBeLessThanOrEqual(
      7 * 86400000,
    );
    expect((await agent.get('/api/auth/me')).body.data.email).toBe(
      person.email,
    );
    expect((await post(agent, '/api/auth/logout', {})).status).toBe(204);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect((await agent.get('/api/projects')).status).toBe(401);
  });
  it('CSRF 누락·변조·Origin 불일치·누락을 차단한다', async () => {
    const agent = request.agent(app);
    const token = await csrf(agent);
    for (const response of [
      await agent.post('/api/auth/login').set('Origin', origin).send(person),
      await agent
        .post('/api/auth/login')
        .set('Origin', origin)
        .set('X-CSRF-Token', 'invalid')
        .send(person),
      await agent
        .post('/api/auth/login')
        .set('Origin', 'https://evil.example')
        .set('X-CSRF-Token', token)
        .send(person),
      await agent
        .post('/api/auth/login')
        .set('X-CSRF-Token', token)
        .send(person),
    ])
      expect(response.status).toBe(403);
  });
  it('로그인 시 세션과 CSRF를 교체하고 이전 쿠키는 재사용 불가하다', async () => {
    const agent = request.agent(app);
    const initial = await agent.get('/api/auth/csrf');
    const oldCookie = String(initial.headers['set-cookie']?.[0]).split(';')[0]!;
    const oldToken = initial.body.data.csrfToken as string;
    const login = await post(agent, '/api/auth/login', person, oldToken);
    expect(login.status).toBe(200);
    expect(String(login.headers['set-cookie']?.[0]).split(';')[0]).not.toBe(
      oldCookie,
    );
    expect(await csrf(agent)).not.toBe(oldToken);
    expect(
      (await request(app).get('/api/auth/me').set('Cookie', oldCookie)).status,
    ).toBe(401);
    expect((await post(agent, '/api/auth/logout', {}, oldToken)).status).toBe(
      403,
    );
    const activeCookie = String(login.headers['set-cookie']?.[0]).split(
      ';',
    )[0]!;
    expect((await post(agent, '/api/auth/logout', {})).status).toBe(204);
    expect(
      (await request(app).get('/api/auth/me').set('Cookie', activeCookie))
        .status,
    ).toBe(401);
  });
  it('이메일 중복을 DB 고유 인덱스로 거부한다', async () => {
    const result = await post(request.agent(app), '/api/auth/register', {
      ...person,
      email: ' AUTH-A@EXAMPLE.COM ',
    });
    expect(result.status).toBe(409);
    expect(result.body.error.code).toBe('EMAIL_IN_USE');
  });
  it('존재하지 않는 계정과 틀린 비밀번호는 같은 오류다', async () => {
    const agent = request.agent(app);
    const invalidPassword = await post(agent, '/api/auth/login', {
      ...person,
      password: 'wrong-password',
    });
    const absentUser = await post(agent, '/api/auth/login', {
      ...person,
      email: 'absent@example.com',
    });
    expect(invalidPassword.status).toBe(401);
    expect(absentUser.body).toEqual(invalidPassword.body);
  });
  it('두 계정 세션을 분리하고 다른 소유자의 프로젝트를 404로 처리한다', async () => {
    const a = request.agent(app);
    const b = request.agent(app);
    const personB = { ...person, email: 'auth-b@example.com' };
    expect((await post(b, '/api/auth/register', personB)).status).toBe(201);
    await post(a, '/api/auth/login', person);
    await post(b, '/api/auth/login', personB);
    const meA = (await a.get('/api/auth/me')).body.data;
    const meB = (await b.get('/api/auth/me')).body.data;
    expect(meA.id).not.toBe(meB.id);
    const project = await Project.create({
      ownerId: meA.id,
      title: '비공개 프로젝트',
    });
    expect((await findOwnedProject(project.id, meA.id)).title).toBe(
      '비공개 프로젝트',
    );
    await expect(findOwnedProject(project.id, meB.id)).rejects.toMatchObject({
      status: 404,
    });
    const response = await b.get(`/api/projects/${project.id}`);
    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain('비공개');
    const tokenB = await csrf(b);
    expect(
      (
        await b
          .patch(`/api/projects/${project.id}`)
          .set('Origin', origin)
          .set('X-CSRF-Token', tokenB)
          .send({ expectedVersion: 0, ownerId: meA.id })
      ).status,
    ).toBe(404);
    expect(
      (
        await b
          .delete(`/api/projects/${project.id}`)
          .set('Origin', origin)
          .set('X-CSRF-Token', tokenB)
          .send({ expectedVersion: 0 })
      ).status,
    ).toBe(404);
    await post(a, '/api/auth/logout', {});
    expect((await b.get('/api/auth/me')).body.data.id).toBe(meB.id);
  });
  it('미인증 보호 API, 잘못된 입력과 DB 미설정을 명확히 처리한다', async () => {
    expect((await request(app).get('/api/projects')).status).toBe(401);
    const invalid = await post(request.agent(app), '/api/auth/register', {
      email: 'bad',
      password: 'short',
      displayName: '',
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.details.length).toBeGreaterThan(0);
    const unavailable = createApp(() => ({
      ready: false,
      database: 'unconfigured',
      message: '미설정',
    }));
    expect((await request(unavailable).get('/api/auth/csrf')).status).toBe(503);
  });
  it('인증 시도 횟수 제한과 운영 쿠키 속성을 확인한다', async () => {
    const restricted = createApp(
      () => ({ ready: true, database: 'connected', message: '연결됨' }),
      {
        origin,
        store,
        sessionSecret: 'test-only-session-secret-at-least-32-characters',
        secureCookies: false,
        authRequestLimit: 1,
        socialRequestLimit: 1,
      },
    );
    const agent = request.agent(restricted);
    expect((await post(agent, '/api/auth/login', person)).status).toBe(200);
    expect((await agent.get('/api/social/friends')).status).toBe(200);
    expect((await agent.get('/api/social/friends')).status).toBe(429);
    const limited = await post(agent, '/api/auth/login', person);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    const secureStore = MongoStore.create({
      mongoUrl: db.getUri(),
      collectionName: 'test_sessions',
    });
    const secureApp = createApp(
      () => ({ ready: true, database: 'connected', message: '연결됨' }),
      {
        origin,
        store: secureStore,
        sessionSecret: 'test-only-session-secret-at-least-32-characters',
        secureCookies: true,
      },
    );
    const response = await request(secureApp)
      .get('/api/auth/csrf')
      .set('X-Forwarded-Proto', 'https');
    expect(String(response.headers['set-cookie'])).toContain('Secure');
    expect(String(response.headers['set-cookie'])).toContain('HttpOnly');
    expect(response.headers['cache-control']).toBe('no-store');
    await secureStore.close();
  });
  it('앱 인스턴스가 바뀌어도 MongoDB 세션이 유지된다', async () => {
    const agent = request.agent(app);
    const login = await post(agent, '/api/auth/login', person);
    expect(login.status).toBe(200);
    const cookie = String(login.headers['set-cookie']?.[0]).split(';')[0]!;
    const secondApp = createApp(
      () => ({ ready: true, database: 'connected', message: '연결됨' }),
      {
        origin,
        store,
        sessionSecret: 'test-only-session-secret-at-least-32-characters',
        secureCookies: false,
      },
    );
    const me = await request(secondApp)
      .get('/api/auth/me')
      .set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe(person.email);
  });
});
