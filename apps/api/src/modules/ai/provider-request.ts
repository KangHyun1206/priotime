import type { GoogleGenAI, GenerateContentParameters } from '@google/genai';
import { ThinkingLevel } from '@google/genai';
import { ApiError } from '../../middleware/errors.js';

export function providerStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('status' in error && typeof error.status === 'number')
    return error.status;
  if ('code' in error && typeof error.code === 'number') return error.code;
  return undefined;
}

// Retry a temporary provider outage once, inside the caller's overall deadline.
export async function generateGeminiContent(
  client: GoogleGenAI,
  request: GenerateContentParameters,
) {
  // Flash Lite supports minimal thinking. Keep interactive planning responsive;
  // output validation still runs independently on the server.
  const configured = /(?:^|\/)gemini-3[\w.-]*flash-lite$/.test(request.model)
    ? {
        ...request,
        config: {
          ...request.config,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      }
    : request;
  try {
    return await client.models.generateContent(configured);
  } catch (error) {
    const status = providerStatus(error);
    if (
      (status !== 500 && status !== 503) ||
      request.config?.abortSignal?.aborted
    )
      throw error;
    return client.models.generateContent(configured);
  }
}

export function providerFailure(error: unknown): ApiError {
  const status = providerStatus(error);
  console.error('AI_PROVIDER_FAILED', {
    status,
    type: error instanceof Error ? error.name : 'Unknown',
  });
  if (status === 429 || status === 500 || status === 503)
    return new ApiError(
      503,
      'AI_BUSY',
      'AI 제공자에 요청이 몰리거나 사용 한도에 도달했습니다. 잠시 후 다시 시도해주세요. 입력은 유지됩니다.',
    );
  if (
    status === 504 ||
    (error instanceof Error &&
      ['AbortError', 'TimeoutError'].includes(error.name))
  )
    return new ApiError(
      503,
      'AI_TIMEOUT',
      'AI 제공자의 응답 시간이 초과되었습니다. 잠시 후 다시 시도해주세요. 입력은 유지됩니다.',
    );
  if (status === 400)
    return new ApiError(
      502,
      'AI_REQUEST_REJECTED',
      'AI 제공자가 요청 형식을 처리하지 못했습니다. 관리자에게 문의해주세요. 입력은 유지됩니다.',
    );
  if (status === 401 || status === 403 || status === 404)
    return new ApiError(
      503,
      'AI_CONFIGURATION_ERROR',
      'AI 제공자의 키·모델·권한 설정을 확인해야 합니다. 관리자에게 문의해주세요.',
    );
  return new ApiError(
    503,
    'AI_UNAVAILABLE',
    'AI 제공자에 연결하지 못했습니다. 잠시 후 다시 시도해주세요. 입력은 유지됩니다.',
  );
}
