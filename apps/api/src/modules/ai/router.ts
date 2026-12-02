import { Router } from 'express';
import { aiPlanRequestSchema } from '@priotime/shared';
import { ApiError } from '../../middleware/errors.js';
import { consumeAiQuota } from '../../db/models/ai-usage.js';
import { planProject, type AiOptions } from './planner.js';

export function createAiRouter(options: AiOptions = {}) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.vary('Cookie');
    next();
  });
  router.post('/plan', async (req, res) => {
    const input = aiPlanRequestSchema.parse(req.body);
    if (!options.provider)
      throw new ApiError(
        503,
        'AI_UNAVAILABLE',
        'AI 기능을 사용할 수 없습니다. 직접 만들기로 계속할 수 있습니다.',
      );
    await consumeAiQuota(res.locals.user!.id, options.dailyLimit ?? 20);
    const result = await planProject(
      input,
      options.provider,
      options.timeoutMs,
    );
    res.json({ data: result });
  });
  return router;
}
