import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:https';
import { generate } from 'selfsigned';
import session from 'express-session';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const ready = () =>
  ({ ready: true, database: 'connected', message: '연결됨' }) as const;
let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'priotime-static-'));
  await mkdir(join(root, 'assets'));
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><html lang="ko"><body>PrioTime SPA</body></html>',
  );
  await writeFile(join(root, 'assets/app-hash.js'), 'console.info("asset");');
  await writeFile(
    join(root, 'app-version.json'),
    JSON.stringify({ version: 'test-build' }),
  );
});
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

describe('프로덕션 정적 배포', () => {
  it('직접 URL·새로고침은 SPA, API와 누락 asset은 404, 캐시는 종류별로 분리한다', async () => {
    const app = createApp(ready, undefined, undefined, { staticRoot: root });
    for (const path of [
      '/',
      '/login',
      '/app/projects/012345678901234567890123',
      '/index.html',
    ]) {
      const res = await request(app).get(path).accept('html');
      expect(res.status).toBe(200);
      expect(res.text).toContain('PrioTime SPA');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-security-policy']).toContain(
        "script-src 'self'",
      );
    }
    const asset = await request(app).get('/assets/app-hash.js');
    const version = await request(app).get('/app-version.json');
    expect(version.body.version).toBe('test-build');
    expect(version.headers['cache-control']).toBe('no-store');
    expect(asset.headers['cache-control']).toContain('immutable');
    expect(asset.headers['cache-control']).toContain('max-age=31536000');
    for (const path of [
      '/api/unknown',
      '/assets/missing.js',
      '/missing.css',
      '/assets/missing',
    ]) {
      const res = await request(app).get(path).accept('html');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect((await request(app).post('/login')).status).toBe(404);
  });
  it('미빌드 디렉터리로 운영을 시작하지 않는다', () => {
    expect(() =>
      createApp(ready, undefined, undefined, {
        staticRoot: join(root, 'missing'),
      }),
    ).toThrow('웹 빌드');
  });
});

describe('실제 로컬 TLS 전송과 Secure 세션', () => {
  let tls: Server;
  let cert: string;
  const store = new session.MemoryStore(); // 이 전송 계층 테스트만 사용. 실제 인증/저장은 별도 Mongo 통합 테스트.
  beforeAll(async () => {
    const credentials = await generate(
      [{ name: 'commonName', value: 'localhost' }],
      {
        keySize: 2048,
        algorithm: 'sha256',
        extensions: [
          { name: 'basicConstraints', cA: true },
          {
            name: 'subjectAltName',
            altNames: [
              { type: 2, value: 'localhost' },
              { type: 7, ip: '127.0.0.1' },
            ],
          },
        ],
      },
    );
    cert = credentials.cert;
    tls = createServer(
      { key: credentials.private, cert },
      createApp(ready, {
        store,
        sessionSecret: 'local-tls-test-secret-at-least-32-characters',
        origin: 'https://localhost',
        secureCookies: true,
      }),
    );
    await new Promise<void>((done) => tls.listen(0, '127.0.0.1', done));
  }, 30000);
  afterAll(async () => {
    store.clear();
    if (tls) await new Promise<void>((done) => tls.close(() => done()));
  });
  it('검증된 TLS 연결에서만 Secure 쿠키를 발급하며 CSRF·Origin·CORS 정책을 유지한다', async () => {
    const first = await request(tls).get('/api/auth/csrf').ca(cert);
    expect(first.status).toBe(200);
    const raw = String(first.headers['set-cookie']);
    for (const flag of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'])
      expect(raw).toContain(flag);
    const cookie = raw.split(';')[0]!;
    const token: string = first.body.data.csrfToken;
    const next = await request(tls)
      .get('/api/auth/csrf')
      .ca(cert)
      .set('Cookie', cookie);
    expect(next.body.data.csrfToken).toBe(token);
    expect(next.headers['access-control-allow-origin']).toBeUndefined();
    const missing = await request(tls)
      .post('/api/auth/login')
      .ca(cert)
      .set('Cookie', cookie)
      .set('Origin', 'https://localhost')
      .send({});
    expect(missing.status).toBe(403);
    const cross = await request(tls)
      .post('/api/auth/login')
      .ca(cert)
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example')
      .set('X-CSRF-Token', token)
      .send({});
    expect(cross.status).toBe(403);
    const valid = await request(tls)
      .post('/api/auth/login')
      .ca(cert)
      .set('Cookie', cookie)
      .set('Origin', 'https://localhost')
      .set('X-CSRF-Token', token)
      .send({});
    // 유효한 전송·세션·CSRF는 통과하고, 빈 로그인 입력 계약에서 거부됩니다.
    expect(valid.status).toBe(400);
    expect(valid.body.error.code).toBe('VALIDATION_ERROR');
  });
});
