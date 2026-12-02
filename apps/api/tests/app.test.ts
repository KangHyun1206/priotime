import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  healthResponseSchema,
  readinessResponseSchema,
} from '@priotime/shared';

const unavailable = {
  ready: false,
  database: 'unconfigured',
  message: 'DB 미설정',
} as const;
const app = createApp(() => unavailable);

describe('Phase 0 API', () => {
  it('DB 미설정이어도 health 계약을 유지한다', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(healthResponseSchema.parse(response.body)).toEqual({
      data: { ok: true },
    });
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
  it('DB 미설정을 성공으로 위장하지 않는다', async () => {
    const response = await request(app).get('/api/ready');
    expect(response.status).toBe(503);
    expect(readinessResponseSchema.parse(response.body).data).toEqual(
      unavailable,
    );
  });
  it('실제 연결 상태 제공자가 준비된 경우 200을 반환한다', async () => {
    const connectedApp = createApp(() => ({
      ready: true,
      database: 'connected',
      message: '연결됨',
    }));
    expect((await request(connectedApp).get('/api/ready')).status).toBe(200);
  });
  it('미구현 API를 명확한 404로 반환한다', async () => {
    const response = await request(app).get('/api/unknown');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
  it('잘못된 JSON을 공통 오류로 반환한다', async () => {
    const response = await request(app)
      .post('/api/projects')
      .set('Content-Type', 'application/json')
      .send('{');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('SyntaxError');
  });
  it('과도한 요청 본문을 차단한다', async () => {
    const response = await request(app)
      .post('/api/unknown')
      .send({ content: 'a'.repeat(25000) });
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
