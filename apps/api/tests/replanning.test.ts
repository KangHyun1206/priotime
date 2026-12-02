import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  applyReplanSchema,
  replanProblems,
  type PublicTask,
  type ReplanChange,
} from '@priotime/shared';
import {
  planRevision,
  validateReplan,
  type ReplanContext,
} from '../src/modules/ai/replanning.js';
import { testReplanProvider } from '../../../e2e/provider.js';
function task(overrides: Partial<PublicTask> = {}): PublicTask {
  return {
    id: randomUUID(),
    parentId: null,
    title: '기존 작업',
    description: '',
    status: 'TODO',
    weight: 1,
    dueDate: null,
    order: 0,
    source: 'manual',
    ...overrides,
  };
}
const add: ReplanChange = {
  action: 'add',
  ref: 'new_main',
  parentRef: null,
  title: '새 작업',
  description: '완료 기준',
  weight: 2,
  dueDate: null,
  reason: '방향 변경',
};
const context: ReplanContext = {
  instruction: '새로운 방향에 맞게 작업을 추가해주세요.',
  project: { title: '기존', description: '', dueDate: null },
  tasks: [],
};

describe('기존 프로젝트 변경안 검증과 모델 경계', () => {
  it('완료 이력·2단계 구조·선택 의존성·저장 이력 한도를 검사한다', () => {
    const main = task();
    const child = task({ parentId: main.id, status: 'DONE' });
    const done = task({ status: 'DONE' });
    expect(
      replanProblems(
        [main, child],
        [{ action: 'remove', taskId: main.id, reason: '제외' }],
      ),
    ).not.toEqual([]);
    expect(
      replanProblems(
        [done],
        [
          {
            action: 'update',
            taskId: done.id,
            title: '수정',
            description: '',
            weight: 1,
            dueDate: null,
            reason: '수정',
          },
        ],
      ),
    ).not.toEqual([]);
    expect(
      replanProblems([done], [{ ...add, parentRef: done.id }]),
    ).not.toEqual([]);
    expect(
      replanProblems([main, child], [{ ...add, parentRef: child.id }]),
    ).not.toEqual([]);
    const newChild = { ...add, ref: 'new_child', parentRef: 'new_main' };
    expect(replanProblems([], [add, newChild])).toEqual([]);
    expect(replanProblems([], [newChild])).not.toEqual([]);
    expect(replanProblems([], [add, add])).not.toEqual([]);
    expect(replanProblems([], [add], 200)).not.toEqual([]);
    expect(
      replanProblems(
        [main],
        [
          { action: 'remove', taskId: main.id, reason: '제외' },
          { ...add, parentRef: main.id },
        ],
      ),
    ).not.toEqual([]);
    expect(
      applyReplanSchema.safeParse({ expectedVersion: 0, changes: [] }).success,
    ).toBe(false);
  });
  it('잘못된 참조·추측 날짜·추가 필드·큰 결과를 거부한다', async () => {
    const valid = JSON.parse(
      await testReplanProvider(context, {
        signal: new AbortController().signal,
        repair: false,
      }),
    );
    expect(validateReplan(JSON.stringify(valid), context)).not.toBeNull();
    expect(
      validateReplan(
        JSON.stringify({
          ...valid,
          project: { ...valid.project, dueDate: '2030-01-01' },
        }),
        context,
      ),
    ).toBeNull();
    expect(
      validateReplan(JSON.stringify(valid), {
        ...context,
        instruction: '2030-01-01까지',
      }),
    ).not.toBeNull();
    expect(
      validateReplan(JSON.stringify({ ...valid, ownerId: 'forged' }), context),
    ).toBeNull();
    expect(validateReplan('x'.repeat(262145), context)).toBeNull();
    expect(
      validateReplan(
        JSON.stringify({
          ...valid,
          changes: [
            { action: 'remove', taskId: randomUUID(), reason: '외부 참조' },
          ],
        }),
        context,
      ),
    ).toBeNull();
  });
  it('잘못된 모델 JSON은 한 번 재시도하고 정상 결과만 반환한다', async () => {
    const raw = await testReplanProvider(context, {
      signal: new AbortController().signal,
      repair: false,
    });
    const provider = vi
      .fn()
      .mockResolvedValueOnce('broken')
      .mockResolvedValueOnce(raw);
    expect((await planRevision(context, provider)).changes).toHaveLength(2);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(provider.mock.calls[1]![1]).toMatchObject({ repair: true });
    expect(provider.mock.calls[0]![1].signal.aborted).toBe(true);
    await expect(planRevision(context, async () => '{}')).rejects.toMatchObject(
      { status: 502, code: 'AI_INVALID_RESPONSE' },
    );
  });
  it('전체 시간 제한과 제공자 오류를 정제하고 취소한다', async () => {
    let signal: AbortSignal | undefined;
    await expect(
      planRevision(
        context,
        async (_input, opts) => {
          signal = opts.signal;
          return new Promise<string>(() => {});
        },
        10,
      ),
    ).rejects.toMatchObject({ status: 503, code: 'AI_TIMEOUT' });
    expect(signal?.aborted).toBe(true);
    await expect(
      planRevision(context, async () => {
        throw new Error('private-key-do-not-expose');
      }),
    ).rejects.toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
  });
});
