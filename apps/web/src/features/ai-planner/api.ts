import { aiPlanResultSchema, type AiPlanRequest } from '@priotime/shared';
import { apiRequest } from '../../lib/api-client.js';

export async function requestPlan(input: AiPlanRequest, signal: AbortSignal) {
  const response = await apiRequest('/api/ai/plan', {
    method: 'POST',
    body: input,
    signal,
  });
  const result: unknown = await response.json();
  if (typeof result !== 'object' || result === null || !('data' in result))
    throw new Error('AI 응답 형식이 올바르지 않습니다.');
  return aiPlanResultSchema.parse(result.data);
}
