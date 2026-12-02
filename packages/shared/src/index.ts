import { z } from 'zod';
export * from './schemas.js';
export * from './progress.js';
export * from './replanning.js';

export const healthResponseSchema = z.object({
  data: z.object({ ok: z.literal(true) }),
});
export const readinessResponseSchema = z.object({
  data: z.object({
    ready: z.boolean(),
    database: z.enum([
      'connected',
      'connecting',
      'disconnected',
      'unconfigured',
    ]),
    message: z.string(),
  }),
});
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z
      .array(z.object({ field: z.string(), message: z.string() }))
      .optional(),
  }),
});
export type Readiness = z.infer<typeof readinessResponseSchema>['data'];
export * from './collaboration.js';
export * from './task-assistant.js';
export * from './teamwork.js';

export * from './workspace.js';
export * from './schedule.js';
