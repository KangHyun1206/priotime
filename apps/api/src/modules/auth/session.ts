import session from 'express-session';
import type { RequestHandler } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../../middleware/errors.js';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    csrfToken?: string;
  }
}
export interface AuthOptions {
  store: session.Store;
  sessionSecret: string;
  origin: string;
  secureCookies: boolean;
  authRequestLimit?: number;
  sessionRequestLimit?: number;
  socialRequestLimit?: number;
}
export const SESSION_COOKIE = 'priotime.sid';
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export function createSessionMiddleware(options: AuthOptions) {
  if (options.sessionSecret.length < 32)
    throw new Error('SESSION_SECRET은 32자 이상이어야 합니다.');
  return session({
    name: SESSION_COOKIE,
    secret: options.sessionSecret,
    store: options.store,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: options.secureCookies,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_LIFETIME_MS,
    },
  });
}
export const newCsrfToken = () => randomBytes(32).toString('hex');
export function csrfProtection(origin: string): RequestHandler {
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      next();
      return;
    }
    if (req.get('Origin') !== origin) {
      next(
        new ApiError(
          403,
          'INVALID_ORIGIN',
          '허용되지 않은 요청 출처입니다. 페이지를 다시 열어주세요.',
        ),
      );
      return;
    }
    const expected = req.session?.csrfToken;
    const supplied = req.get('X-CSRF-Token');
    if (
      !expected ||
      !supplied ||
      !/^[a-f0-9]{64}$/.test(supplied) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
    ) {
      next(
        new ApiError(
          403,
          'INVALID_CSRF',
          '보안 확인이 만료되었습니다. 다시 시도해주세요.',
        ),
      );
      return;
    }
    next();
  };
}
