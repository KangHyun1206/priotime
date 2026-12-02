import { describe, expect, it, vi } from 'vitest';
import { planProject, providedDates } from '../src/modules/ai/planner.js';
import type { AiPlanRequest } from '@priotime/shared';

const input: AiPlanRequest = {
  idea: '대학생을 위한 개인 프로젝트 관리 웹 서비스를 혼자 개발하고 싶습니다.',
  known: {},
  answers: [],
  round: 0,
};
const task = {
  tempId: 'm1',
  parentTempId: null,
  title: '요구사항 정리',
  description: '',
  weight: 1,
  dueDate: null,
  order: 0,
};
const draft = {
  kind: 'draft',
  project: { title: '웹서비스', description: '개인 개발', dueDate: null },
  tasks: [task],
  assumptions: ['마감일은 미정입니다.'],
};

describe('AI 계획 검증·복구 (모델 Mock)', () => {
  it('정상 초안을 반환하며 모델에는 데이터와 취소 신호만 전달한다', async () => {
    const provider = vi.fn(async () => JSON.stringify(draft));
    expect(await planProject(input, provider)).toEqual(draft);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(provider.mock.calls[0]?.length).toBe(2);
  });
  it('잘못된 응답은 정확히 한 번만 수정 요청한다', async () => {
    const provider = vi
      .fn()
      .mockResolvedValueOnce('{invalid')
      .mockResolvedValueOnce(JSON.stringify(draft));
    expect(await planProject(input, provider)).toEqual(draft);
    expect(provider.mock.calls[1]?.[1].repair).toBe(true);
    expect(provider).toHaveBeenCalledTimes(2);
  });
  it('반복 형식 오류는 502이며 원문을 오류에 노출하지 않는다', async () => {
    const provider = vi.fn(async () => 'secret-model-output');
    await expect(planProject(input, provider)).rejects.toMatchObject({
      status: 502,
      code: 'AI_INVALID_RESPONSE',
    });
    expect(provider).toHaveBeenCalledTimes(2);
  });
  it('마지막 라운드의 추가 질문을 거부하고 복구한다', async () => {
    const followUp = {
      kind: 'follow_up',
      questions: [{ field: 'goal', question: '목표가 무엇인가요?' }],
    };
    const provider = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify(followUp))
      .mockResolvedValueOnce(JSON.stringify(draft));
    expect((await planProject({ ...input, round: 2 }, provider)).kind).toBe(
      'draft',
    );
  });
  it('사용자가 입력하지 않은 날짜를 거부한다', async () => {
    const provider = vi.fn(async () =>
      JSON.stringify({
        ...draft,
        project: { ...draft.project, dueDate: '2026-12-10' },
      }),
    );
    await expect(planProject(input, provider)).rejects.toMatchObject({
      code: 'AI_INVALID_RESPONSE',
    });
    expect(provider).toHaveBeenCalledTimes(2);
  });
  it('직접 제공한 유효한 날짜만 허용한다', async () => {
    const request = {
      ...input,
      known: { deadline: '2026-12-10' },
      answers: [
        {
          field: 'constraints' as const,
          answer: '시연은 2026-12-09 예정입니다.',
        },
      ],
    };
    expect([...providedDates(request)].sort()).toEqual([
      '2026-12-09',
      '2026-12-10',
    ]);
    const value = {
      ...draft,
      project: { ...draft.project, dueDate: '2026-12-10' },
    };
    expect(
      await planProject(request, async () => JSON.stringify(value)),
    ).toEqual(value);
  });
  it('전체 처리 시간 초과 시 503이며 모델에 취소 신호를 보낸다', async () => {
    let signal: AbortSignal | undefined;
    const provider = vi.fn((_request, context) => {
      signal = context.signal;
      return new Promise<string>(() => {});
    });
    await expect(planProject(input, provider, 20)).rejects.toMatchObject({
      status: 503,
      code: 'AI_TIMEOUT',
    });
    expect(signal?.aborted).toBe(true);
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it('모델 과부하와 인증 실패를 민감 정보 없이 통일한다', async () => {
    await expect(
      planProject(input, async () => {
        throw { status: 429, message: 'private-provider-error' };
      }),
    ).rejects.toMatchObject({ status: 503, code: 'AI_BUSY' });
    await expect(
      planProject(input, async () => {
        throw { status: 403, message: 'private-key-value' };
      }),
    ).rejects.toMatchObject({ status: 503, code: 'AI_CONFIGURATION_ERROR' });
  });
  it('요청 형식 거부와 제공자 시간 초과는 키·권한 오류로 오인하지 않는다', async () => {
    await expect(
      planProject(input, async () => {
        throw { status: 400 };
      }),
    ).rejects.toMatchObject({ status: 502, code: 'AI_REQUEST_REJECTED' });
    await expect(
      planProject(input, async () => {
        throw { status: 504 };
      }),
    ).rejects.toMatchObject({ status: 503, code: 'AI_TIMEOUT' });
  });
  it('출력 크기 초과도 저장 없이 거부한다', async () => {
    await expect(
      planProject(input, async () => 'a'.repeat(300000)),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
  });
});
