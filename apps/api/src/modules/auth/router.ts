import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { loginSchema, registerSchema } from '@priotime/shared';
import { User, serializeUser } from '../../db/models/user.js';
import { ApiError } from '../../middleware/errors.js';
import {
  hashPassword,
  verifyPassword,
  verifyLegacyPassword,
} from './password.js';
import { requireAuth } from './middleware.js';
import {
  csrfProtection,
  newCsrfToken,
  SESSION_COOKIE,
  type AuthOptions,
} from './session.js';

export function createAuthRouter(options: AuthOptions) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.vary('Cookie');
    next();
  });
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: options.sessionRequestLimit ?? 150,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: {
        error: {
          code: 'RATE_LIMITED',
          message: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
        },
      },
    }),
  );
  router.get('/csrf', (req, res) => {
    req.session.csrfToken ??= newCsrfToken();
    res.json({ data: { csrfToken: req.session.csrfToken } });
  });
  router.use(csrfProtection(options.origin));
  const attempts = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.authRequestLimit ?? 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: '인증 시도가 너무 많습니다. 15분 후 다시 시도하세요.',
      },
    },
  });
  router.post('/register', attempts, async (req, res) => {
    const input = registerSchema.parse(req.body);
    if (input.handle && /^u_[a-f0-9]{24}$/.test(input.handle))
      throw new ApiError(400, 'RESERVED_HANDLE', '다른 아이디를 선택하세요.');
    if (await User.exists({ email: input.email }))
      throw new ApiError(
        409,
        'EMAIL_IN_USE',
        '이미 사용 중인 이메일입니다. 로그인해주세요.',
      );
    if (input.handle && (await User.exists({ handle: input.handle })))
      throw new ApiError(
        409,
        'HANDLE_IN_USE',
        '이미 사용 중인 아이디입니다. 다른 아이디를 입력하세요.',
      );
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await User.create({
        ...(input.handle ? { handle: input.handle } : {}),
        email: input.email,
        displayName: input.displayName,
        passwordHash,
      });
      res.status(201).json({ data: serializeUser(user) });
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      ) {
        const handleConflict =
          'keyPattern' in error &&
          typeof error.keyPattern === 'object' &&
          error.keyPattern !== null &&
          'handle' in error.keyPattern;
        throw new ApiError(
          409,
          handleConflict ? 'HANDLE_IN_USE' : 'EMAIL_IN_USE',
          handleConflict
            ? '이미 사용 중인 아이디입니다.'
            : '이미 사용 중인 이메일입니다. 로그인해주세요.',
        );
      }
      throw error;
    }
  });
  router.post('/login', attempts, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const user = await User.findOne({ email: input.email }).select(
      '+passwordHash +password +name',
    );
    // 없는 계정도 동일한 비용의 해시 연산을 수행합니다.
    const valid = user
      ? user.passwordHash
        ? await verifyPassword(input.password, user.passwordHash)
        : verifyLegacyPassword(input.password, user.password)
      : (await hashPassword(input.password), false);
    if (!user || !valid)
      throw new ApiError(
        401,
        'INVALID_CREDENTIALS',
        '이메일 또는 비밀번호를 확인해주세요.',
      );
    const displayName = serializeUser(user).displayName;
    if (
      !user.passwordHash?.startsWith('scrypt$') ||
      !user.displayName ||
      user.password !== undefined
    ) {
      const updated = await User.findOneAndUpdate(
        {
          _id: user._id,
          ...(user.passwordHash
            ? { passwordHash: user.passwordHash }
            : { passwordHash: { $exists: false }, password: user.password }),
        },
        {
          $set: {
            passwordHash: await hashPassword(input.password),
            displayName,
          },
          $unset: { password: '' },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new ApiError(
          409,
          'ACCOUNT_CHANGED',
          '계정 정보가 변경되었습니다. 다시 로그인해주세요.',
        );
      user.displayName = updated.displayName;
    }
    await new Promise<void>((resolve, reject) =>
      req.session.regenerate((error: unknown) =>
        error ? reject(error) : resolve(),
      ),
    );
    req.session.userId = user._id.toHexString();
    req.session.csrfToken = newCsrfToken();
    await new Promise<void>((resolve, reject) =>
      req.session.save((error: unknown) => (error ? reject(error) : resolve())),
    );
    res.json({ data: serializeUser(user) });
  });
  router.get('/me', requireAuth, (_req, res) => {
    res.json({ data: res.locals.user });
  });
  router.post('/logout', requireAuth, async (req, res) => {
    await new Promise<void>((resolve, reject) =>
      req.session.destroy((error: unknown) =>
        error ? reject(error) : resolve(),
      ),
    );
    res.clearCookie(SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      secure: options.secureCookies,
      sameSite: 'lax',
    });
    res.status(204).end();
  });
  return router;
}
