import { coverageCriteria } from '@priotime/shared';
import { describe, expect, it } from 'vitest';
import {
  adviseTasks,
  type TaskAssistantInput,
} from '../src/modules/ai/task-assistant.js';

const input: TaskAssistantInput = {
  mode: 'generate',
  instruction: '',
  project: { title: '서비스', description: '' },
  main: { id: 'main', title: '구현', description: '' },
  children: [],
};
const result = {
  suggestions: [
    { title: '결과물 작성', description: '완료 기준을 확인합니다.', weight: 2 },
  ],
  review: {
    coverage: coverageCriteria.map((criterion) => ({
      criterion,
      verdict: '판단 불가',
      evidence: '명세를 확인해야 합니다.',
      recommendation: '상세 명세 추가',
    })),
    summary: '참고용 검토',
    strengths: [],
    issues: [],
    nextSteps: [],
  },
};
describe('하위 AI 응답 검증', () => {
  it('잘못된 형식은 한 번 복구하고 검증한 응답만 반환한다', async () => {
    const attempts: boolean[] = [];
    const output = await adviseTasks(input, async (_input, context) => {
      attempts.push(context.repair);
      return context.repair ? JSON.stringify(result) : '{}';
    });
    expect(output).toEqual(result);
    expect(attempts).toEqual([false, true]);
  });
  it('없는 작업 참조·빈 생성·허용하지 않은 날짜·중복 이름을 거부한다', async () => {
    for (const response of [
      {
        ...result,
        review: {
          ...result.review,
          issues: [{ taskId: 'unknown', message: '문제', suggestion: '수정' }],
        },
      },
      { ...result, suggestions: [] },
      {
        ...result,
        suggestions: [{ ...result.suggestions[0], dueDate: '2030-01-01' }],
      },
      {
        ...result,
        suggestions: [result.suggestions[0], result.suggestions[0]],
      },
    ])
      await expect(
        adviseTasks(input, async () => JSON.stringify(response)),
      ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
  });
  it('리뷰 모드의 새 작업 생성과 기존 하위의 중복 제안을 거부한다', async () => {
    await expect(
      adviseTasks({ ...input, mode: 'review' }, async () =>
        JSON.stringify(result),
      ),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
    await expect(
      adviseTasks(
        {
          ...input,
          children: [
            {
              id: 'child',
              title: '결과물 작성',
              description: '',
              weight: 1,
              status: 'TODO',
            },
          ],
        },
        async () => JSON.stringify(result),
      ),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
  });
  it('응답 크기·제공자 실패·시간 초과를 성공으로 위장하지 않는다', async () => {
    await expect(
      adviseTasks(input, async () => 'x'.repeat(110 * 1024)),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
    await expect(
      adviseTasks(input, async () => {
        throw new Error('private-provider-error');
      }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    await expect(
      adviseTasks(input, async () => new Promise(() => {}), 5),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT' });
  });
});

it('목표별 충족도 검토가 누락되거나 같은 기준이 반복되면 재검증 후 거부한다', async () => {
  for (const coverage of [
    [],
    [...result.review.coverage.slice(0, 4), result.review.coverage[0]],
  ]) {
    await expect(
      adviseTasks(input, async () =>
        JSON.stringify({ ...result, review: { ...result.review, coverage } }),
      ),
    ).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
  }
});
