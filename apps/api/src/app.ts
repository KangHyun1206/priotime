import express from 'express';
import type { ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import type { Readiness } from '@priotime/shared';
import { ZodError } from 'zod';
import { ApiError } from './middleware/errors.js';
import { createAuthRouter } from './modules/auth/router.js';
import {
  createSessionMiddleware,
  csrfProtection,
  type AuthOptions,
} from './modules/auth/session.js';
import { requireAuth } from './modules/auth/middleware.js';
import { createProjectsRouter } from './modules/projects/router.js';
import { createAiRouter } from './modules/ai/router.js';
import type { AiOptions } from './modules/ai/planner.js';
import { createSocialRouter } from './modules/social/router.js';
import { existsSync } from 'node:fs';
import { join, extname } from 'node:path';

export function createApp(
  readiness: () => Readiness | Promise<Readiness>,
  auth?: AuthOptions,
  ai?: AiOptions,
  web?: { staticRoot: string },
) {
  if (web && !existsSync(join(web.staticRoot, 'index.html')))
    throw new Error('웹 빌드가 없습니다. npm run build를 먼저 실행하세요.');
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  // 승인된 초안은 여러 작업을 원자적으로 생성하므로 생성 요청에만 별도 상한을 둡니다.
  app.post('/api/projects', express.json({ limit: '512kb' }));
  app.post(
    '/api/projects/:projectId/ai/replan/apply',
    express.json({ limit: '256kb' }),
  );
  app.post(
    '/api/projects/:projectId/tasks/:taskId/subtasks',
    express.json({ limit: '128kb' }),
  );
  app.use(express.json({ limit: '24kb' }));
  app.get('/api/health', (_req, res) => {
    res.json({ data: { ok: true } });
  });
  app.get('/api/ready', async (_req, res) => {
    const state = await readiness();
    res.status(state.ready ? 200 : 503).json({ data: state });
  });
  if (auth) {
    if (auth.secureCookies) app.set('trust proxy', 'loopback');
    app.use(
      '/api',
      async (_req, _res, next) => {
        if (!(await readiness()).ready)
          throw new ApiError(
            503,
            'AUTH_UNAVAILABLE',
            '인증 저장소에 연결할 수 없습니다. 잠시 후 다시 시도하세요.',
          );
        next();
      },
      createSessionMiddleware(auth),
    );
    app.use('/api/auth', createAuthRouter(auth));
  } else {
    app.use('/api/auth', () => {
      throw new ApiError(
        503,
        'AUTH_UNAVAILABLE',
        '인증을 사용하려면 MongoDB와 SESSION_SECRET 설정이 필요합니다.',
      );
    });
  }
  app.use('/api/projects', requireAuth);
  if (auth) app.use('/api/projects', csrfProtection(auth.origin));
  app.use('/api/projects', createProjectsRouter(ai));
  app.use('/api/social', requireAuth);
  if (auth) app.use('/api/social', csrfProtection(auth.origin));
  app.use('/api/social', createSocialRouter(auth?.socialRequestLimit));
  app.use('/api/ai', requireAuth);
  if (auth) app.use('/api/ai', csrfProtection(auth.origin));
  app.use('/api/ai', createAiRouter(ai));
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: '요청한 API를 찾을 수 없습니다.' },
    });
  });
  if (web) {
    app.use(
      '/assets',
      express.static(join(web.staticRoot, 'assets'), {
        immutable: true,
        maxAge: '1y',
        index: false,
      }),
    );
    app.use(
      express.static(web.staticRoot, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, path) => {
          if (path.endsWith('index.html') || path.endsWith('app-version.json'))
            res.setHeader('Cache-Control', 'no-store');
        },
      }),
    );
    app.get('/{*path}', (req, res, next) => {
      if (
        req.path.startsWith('/assets/') ||
        extname(req.path) ||
        !req.accepts('html')
      ) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(join(web.staticRoot, 'index.html'));
    });
  }
  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: '요청한 경로를 찾을 수 없습니다.',
      },
    });
  });
  const errorHandler: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    _next,
  ) => {
    if (error instanceof ApiError) {
      res
        .status(error.status)
        .json({ error: { code: error.code, message: error.message } });
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: '입력값을 확인해주세요.',
          details: error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
      return;
    }
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? error.status
        : undefined;
    if (status === 413) {
      res.status(413).json({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: '요청 크기가 너무 큽니다.',
        },
      });
      return;
    }
    if (error instanceof SyntaxError && status === 400) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: '올바른 JSON 형식으로 요청하세요.',
          details: [],
        },
      });
      return;
    }
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: '서버 오류가 발생했습니다.' },
    });
  };
  app.use(errorHandler);
  return app;
}
