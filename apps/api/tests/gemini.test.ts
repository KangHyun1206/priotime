import { beforeEach, describe, expect, it, vi } from 'vitest';
const sdk = vi.hoisted(() => ({
  generateContent: vi.fn(),
  constructor: vi.fn(),
}));
vi.mock('@google/genai', () => ({
  ThinkingLevel: { MINIMAL: 'MINIMAL' },
  GoogleGenAI: class {
    models = { generateContent: sdk.generateContent };
    constructor(options: unknown) {
      sdk.constructor(options);
    }
  },
}));
import { createReplanGeminiProvider } from '../src/modules/ai/replanning.js';
import { createGeminiProvider } from '../src/modules/ai/gemini.js';
import { createTaskGeminiProvider } from '../src/modules/ai/task-assistant.js';
import type { AiPlanRequest } from '@priotime/shared';

const input: AiPlanRequest = {
  idea: '개인 프로젝트를 작업으로 나누고 진행률을 추적하는 서비스를 만들고 싶습니다.',
  known: {},
  answers: [],
  round: 0,
};
beforeEach(() => {
  sdk.generateContent.mockReset();
  sdk.constructor.mockClear();
});
describe('Gemini 공식 SDK 어댑터 — SDK Mock', () => {
  it('Flash Lite 대화형 요청은 최소 추론으로 처리하고 취소 신호를 유지한다', async () => {
    sdk.generateContent.mockResolvedValue({ text: '{}' });
    const signal = new AbortController().signal;
    await createGeminiProvider('test-key', 'gemini-3.5-flash-lite')!(input, {
      signal,
      repair: false,
    });
    expect(sdk.generateContent.mock.calls[0]![0].config).toMatchObject({
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      abortSignal: signal,
    });
  });
  it('제공자의 일시적인 503은 한 번 재시도하고 정상 초안을 반환한다', async () => {
    sdk.generateContent
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce({ text: '{"result":{"kind":"draft"}}' });
    const result = await createGeminiProvider('test-key', 'test-model')!(
      input,
      { signal: new AbortController().signal, repair: false },
    );
    expect(JSON.parse(result).kind).toBe('draft');
    expect(sdk.generateContent).toHaveBeenCalledTimes(2);
  });
  it('권한 오류와 취소된 요청은 제공자 재시도를 하지 않는다', async () => {
    sdk.generateContent.mockRejectedValue({ status: 403 });
    await expect(
      createGeminiProvider('test-key', 'test-model')!(input, {
        signal: new AbortController().signal,
        repair: false,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
    sdk.generateContent.mockClear();
    sdk.generateContent.mockRejectedValue({ status: 503 });
    await expect(
      createGeminiProvider('test-key', 'test-model')!(input, {
        signal: AbortSignal.abort(),
        repair: false,
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
  });
  it('하위 작업 코치도 서버 키·모델·구조화 출력과 취소 신호를 사용한다', async () => {
    expect(createTaskGeminiProvider()).toBeUndefined();
    expect(createTaskGeminiProvider('test-only-key')).toBeUndefined();
    sdk.generateContent.mockResolvedValue({
      text: '{"suggestions":[],"review":{}}',
    });
    const signal = new AbortController().signal;
    await createTaskGeminiProvider('test-only-key', 'test-only-model')!(
      {
        mode: 'review',
        instruction: '완료 기준 검토',
        project: { title: '서비스', description: '' },
        main: { id: 'main', title: '구현', description: '' },
        children: [],
      },
      { signal, repair: false },
    );
    const call = sdk.generateContent.mock.calls[0]![0];
    expect(call.model).toBe('test-only-model');
    expect(call.config.responseMimeType).toBe('application/json');
    expect(
      call.config.responseJsonSchema.properties.suggestions.items.properties
        .weight,
    ).toEqual({ type: 'integer', enum: [1, 2, 3] });
    expect(call.config.abortSignal).toBe(signal);
    expect(call.config.tools).toBeUndefined();
    expect(call.contents).not.toContain('test-only-key');
    expect(call.contents).not.toContain('ownerId');
  });
  it('키나 모델이 없으면 SDK를 만들거나 외부 호출하지 않는다', () => {
    expect(createGeminiProvider()).toBeUndefined();
    expect(createGeminiProvider('test-key')).toBeUndefined();
    expect(sdk.constructor).not.toHaveBeenCalled();
  });
  it('서버 키·모델과 JSON Schema·취소 신호를 사용하며 도구를 부여하지 않는다', async () => {
    sdk.generateContent.mockResolvedValue({
      text: JSON.stringify({
        result: {
          kind: 'follow_up',
          questions: [{ field: 'scope', question: '범위는 무엇인가요?' }],
        },
      }),
    });
    const provider = createGeminiProvider('test-only-key', 'test-only-model')!;
    const signal = new AbortController().signal;
    const raw = await provider(input, { signal, repair: false });
    expect(JSON.parse(raw).kind).toBe('follow_up');
    expect(sdk.constructor).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'test-only-key',
        httpOptions: { timeout: 28000, retryOptions: { attempts: 1 } },
      }),
    );
    const call = sdk.generateContent.mock.calls[0]![0];
    expect(call.model).toBe('test-only-model');
    expect(call.config.responseMimeType).toBe('application/json');
    expect(call.config.responseJsonSchema.properties.result.anyOf).toHaveLength(
      2,
    );
    expect(call.config.abortSignal).toBe(signal);
    expect(call.config.tools).toBeUndefined();
    expect(call.contents).not.toContain('test-only-key');
    expect(call.contents).not.toContain('userId');
  });
  it('불완전한 모델 JSON을 검증기로 전달해 제한된 재시도가 가능하게 한다', async () => {
    sdk.generateContent.mockResolvedValue({ text: '{malformed' });
    expect(
      await createGeminiProvider('test-only-key', 'test-only-model')!(input, {
        signal: new AbortController().signal,
        repair: true,
      }),
    ).toBe('{malformed');
  });
});

it('기존 프로젝트 재계획도 서버 모델·구조화 출력·취소 신호를 사용한다', async () => {
  expect(createReplanGeminiProvider()).toBeUndefined();
  expect(createReplanGeminiProvider('test-only-key')).toBeUndefined();
  expect(sdk.constructor).not.toHaveBeenCalled();
  sdk.generateContent.mockResolvedValue({ text: '{}' });
  const signal = new AbortController().signal;
  await createReplanGeminiProvider('test-only-key', 'test-only-model')!(
    {
      instruction: '방향 변경 요청입니다.',
      project: { title: '기존', description: '', dueDate: null },
      tasks: [],
    },
    { signal, repair: false },
  );
  const call = sdk.generateContent.mock.calls[0]![0];
  expect(call.model).toBe('test-only-model');
  expect(call.config.abortSignal).toBe(signal);
  expect(call.config.tools).toBeUndefined();
  expect(call.config.responseMimeType).toBe('application/json');
  expect(
    call.config.responseJsonSchema.properties.changes.items.anyOf,
  ).toHaveLength(3);
  expect(JSON.stringify(call.config.responseJsonSchema)).not.toContain(
    '"const"',
  );
  expect(call.contents).not.toContain('test-only-key');
});
