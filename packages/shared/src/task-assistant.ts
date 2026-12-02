import { z } from 'zod';

export const subtaskSuggestionSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  description: z.string().max(2000),
  weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});
export const coverageCriteria = [
  '목표 충족',
  '누락·중복',
  '완료 기준',
  '의존·실행 순서',
  '난이도 적절성',
] as const;
export const taskAdviceSchema = z.strictObject({
  summary: z.string().trim().min(1).max(1000),
  coverage: z
    .array(
      z.strictObject({
        criterion: z.enum(coverageCriteria),
        verdict: z.enum(['충족', '보완 필요', '판단 불가']),
        evidence: z.string().trim().min(1).max(500),
        recommendation: z.string().max(500),
      }),
    )
    .length(5)
    .refine(
      (items) => new Set(items.map((item) => item.criterion)).size === 5,
      '모든 검토 기준을 각각 평가해야 합니다.',
    ),
  strengths: z.array(z.string().trim().min(1).max(500)).max(8),
  issues: z
    .array(
      z.strictObject({
        taskId: z.string().nullable(),
        message: z.string().trim().min(1).max(500),
        suggestion: z.string().trim().min(1).max(500),
      }),
    )
    .max(12),
  nextSteps: z.array(z.string().trim().min(1).max(500)).max(8),
});
export const taskAssistantResultSchema = z.strictObject({
  suggestions: z.array(subtaskSuggestionSchema).max(12),
  review: taskAdviceSchema,
});
export const taskAssistantRequestSchema = z.strictObject({
  mode: z.enum(['generate', 'review']),
  proposedDraft: z.array(subtaskSuggestionSchema).min(1).max(12).optional(),
  instruction: z.string().max(1500).default(''),
  expectedVersion: z.number().int().nonnegative(),
});
export const approveSubtasksSchema = z.strictObject({
  expectedVersion: z.number().int().nonnegative(),
  tasks: z.array(subtaskSuggestionSchema).min(1).max(12),
});
export type TaskAssistantResult = z.infer<typeof taskAssistantResultSchema>;
export type SubtaskSuggestion = z.infer<typeof subtaskSuggestionSchema>;
