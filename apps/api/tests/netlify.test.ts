import express from 'express';
import session from 'express-session';
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { adaptNetlifyApp, type NetlifyEvent } from '../src/netlify.js';

const response = z.object({
  statusCode: z.number(),
  body: z.string(),
  headers: z.record(z.string(), z.unknown()).optional(),
  multiValueHeaders: z.record(z.string(), z.array(z.string())).optional(),
});
describe('Netlify Lambda 어댑터', () => {
  it('공개 API와 직접 함수 경로를 동일하게 처리하고 API 404를 HTML로 바꾸지 않는다', async () => {
    const run = adaptNetlifyApp(
      createApp(() => ({
        ready: true,
        database: 'connected',
        message: 'test',
      })),
    );
    for (const path of ['/api/health', '/.netlify/functions/api/health']) {
      const result = response.parse(
        await run({
          path,
          httpMethod: 'GET',
          headers: { host: 'example.netlify.app' },
        }),
      );
      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body).data.ok).toBe(true);
    }
    const missing = response.parse(
      await run({ path: '/api/not-found', httpMethod: 'GET', headers: {} }),
    );
    expect(missing.statusCode).toBe(404);
    expect(JSON.parse(missing.body).error.code).toBe('NOT_FOUND');
  });
  it('프록시 TLS 환경에서 Secure 쿠키를 만들고 Origin과 CSRF 검사를 유지한다', async () => {
    const app = createApp(
      () => ({ ready: true, database: 'connected', message: 'test' }),
      {
        store: new session.MemoryStore(),
        sessionSecret: 'netlify-test-only-secret-more-than-32-characters',
        origin: 'https://example.netlify.app',
        secureCookies: true,
      },
    );
    const run = adaptNetlifyApp(app);
    const first = response.parse(
      await run({
        path: '/api/auth/csrf',
        httpMethod: 'GET',
        headers: { host: 'example.netlify.app' },
      }),
    );
    expect(first.statusCode).toBe(200);
    const cookies = first.multiValueHeaders?.['set-cookie'] ?? [];
    expect(cookies.join(';')).toContain('Secure');
    expect(cookies.join(';')).toContain('HttpOnly');
    const cookie = cookies.map((value) => value.split(';')[0]).join('; ');
    const token = JSON.parse(first.body).data.csrfToken;
    const event: NetlifyEvent = {
      path: '/api/auth/logout',
      httpMethod: 'POST',
      headers: {
        host: 'example.netlify.app',
        cookie,
        'content-type': 'application/json',
        origin: 'https://wrong.example',
        'x-csrf-token': token,
      },
      body: '{}',
    };
    expect(response.parse(await run(event)).statusCode).toBe(403);
    expect(
      response.parse(
        await run({
          ...event,
          headers: {
            ...event.headers,
            origin: 'https://example.netlify.app',
            'x-csrf-token': 'invalid',
          },
        }),
      ).statusCode,
    ).toBe(403);
  });
  it('플랫폼 IP만 사용하고 클라이언트의 X-Forwarded 헤더를 신뢰하지 않는다', async () => {
    const app = express();
    app.get('/api/ip', (req, res) =>
      res.json({ ip: req.ip, secure: req.secure }),
    );
    const run = adaptNetlifyApp(app);
    const result = response.parse(
      await run({
        path: '/api/ip',
        httpMethod: 'GET',
        headers: {
          'x-nf-client-connection-ip': '203.0.113.7',
          'x-forwarded-for': '192.0.2.9',
          'x-forwarded-proto': 'http',
        },
      }),
    );
    expect(JSON.parse(result.body)).toEqual({
      ip: '203.0.113.7',
      secure: true,
    });
  });
});
