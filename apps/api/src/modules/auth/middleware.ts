import type { RequestHandler } from 'express';
import { User, serializeUser } from '../../db/models/user.js';
import { ApiError } from '../../middleware/errors.js';
import type { PublicUser } from '@priotime/shared';

declare module 'express-serve-static-core' {
  interface Locals {
    user?: PublicUser;
  }
}
export const requireAuth: RequestHandler = async (req, res, next) => {
  const userId = req.session?.userId;
  if (!userId)
    throw new ApiError(401, 'UNAUTHENTICATED', '로그인이 필요합니다.');
  const user = await User.findById(userId);
  if (!user) {
    await new Promise<void>((resolve, reject) =>
      req.session.destroy((error: unknown) =>
        error ? reject(error) : resolve(),
      ),
    );
    throw new ApiError(401, 'UNAUTHENTICATED', '로그인이 필요합니다.');
  }
  res.locals.user = serializeUser(user);
  next();
};
