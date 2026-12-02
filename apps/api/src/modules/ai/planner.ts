import {
  aiPlanResultSchema,
  dateOnlySchema,
  type AiPlanRequest,
  type AiPlanResult,
} from '@priotime/shared';
import { ApiError } from '../../middleware/errors.js';
import type { TaskProvider } from './task-assistant.js';
import type { ReplanProvider } from './replanning.js';
import { providerFailure } from './provider-request.js';

export type PlanProvider = (
  input: AiPlanRequest,
  context: { signal: AbortSignal; repair: boolean },
) => Promise<string>;
export interface AiOptions {
  replanProvider?: ReplanProvider;
  taskProvider?: TaskProvider;
  provider?: PlanProvider;
  dailyLimit?: number;
  timeoutMs?: number;
}

export function providedDates(input: AiPlanRequest): Set<string> {
  const text = [
    input.idea,
    ...Object.values(input.known),
    ...input.answers.map((answer) => answer.answer),
  ]
    .filter((value): value is string => typeof value === 'string')
    .join('\n');
  return new Set(
    (text.match(/(?<![0-9])[0-9]{4}-[0-9]{2}-[0-9]{2}(?![0-9])/g) ?? []).filter(
      (value) => dateOnlySchema.safeParse(value).success,
    ),
  );
}
function validateOutput(
  raw: string,
  input: AiPlanRequest,
): AiPlanResult | null {
  if (Buffer.byteLength(raw, 'utf8') > 256 * 1024) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = aiPlanResultSchema.safeParse(json);
  if (!parsed.success) return null;
  const result = parsed.data;
  if (result.kind === 'follow_up') return input.round < 2 ? result : null;
  const allowed = providedDates(input);
  if (
    [result.project.dueDate, ...result.tasks.map((task) => task.dueDate)].some(
      (value) => value !== null && !allowed.has(value),
    )
  )
    return null;
  return result;
}
export async function planProject(
  input: AiPlanRequest,
  provider: PlanProvider,
  timeoutMs = 28000,
): Promise<AiPlanResult> {
  if (timeoutMs < 1 || timeoutMs > 30000)
    throw new Error('AI 처리 시간은 1~30000ms로 설정하세요.');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        new ApiError(
          503,
          'AI_TIMEOUT',
          'AI 응답 시간이 초과되었습니다. 다시 시도하거나 직접 만들기로 계속해주세요.',
        ),
      );
    }, timeoutMs);
  });
  async function generate() {
    for (let attempt = 0; attempt < 2; attempt++) {
      let raw: string;
      try {
        raw = await provider(input, {
          signal: controller.signal,
          repair: attempt === 1,
        });
      } catch (error) {
        if (controller.signal.aborted)
          throw new ApiError(
            503,
            'AI_TIMEOUT',
            'AI 응답 시간이 초과되었습니다.',
          );
        throw providerFailure(error);
      }
      if (controller.signal.aborted)
        throw new ApiError(503, 'AI_TIMEOUT', 'AI 응답 시간이 초과되었습니다.');
      const result = validateOutput(raw, input);
      if (result) return result;
    }
    throw new ApiError(
      502,
      'AI_INVALID_RESPONSE',
      'AI 초안의 형식이나 일정이 올바르지 않습니다. 다시 시도하거나 직접 만들기로 계속해주세요.',
    );
  }
  try {
    return await Promise.race([generate(), timeout]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
