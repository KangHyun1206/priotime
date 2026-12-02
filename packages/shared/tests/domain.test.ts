import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  aiPlanResultSchema,
  createProjectSchema,
  dateOnlySchema,
  taskListSchema,
  updateTaskSchema,
  registerSchema,
} from '../src/schemas.js';
import {
  getProgress,
  getStats,
  deriveTaskStatuses,
  softDeleteTask,
  getToday,
  getTaskProgress,
} from '../src/progress.js';
import type { Task } from '../src/schemas.js';

const now = new Date('2026-11-20T03:00:00Z');
function task(overrides: Partial<Task> = {}): Task {
  return {
    id: randomUUID(),
    parentId: null,
    title: '작업',
    description: '',
    status: 'TODO',
    weight: 1,
    dueDate: null,
    order: 0,
    source: 'manual',
    deletedAt: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
const draftTask = (tempId = 'm1', parentTempId: string | null = null) => ({
  tempId,
  parentTempId,
  title: '설계',
  description: '',
  weight: 1,
  dueDate: null,
  order: 0,
});
const draft = (tasks = [draftTask()]) => ({
  kind: 'draft',
  project: { title: '프로젝트', description: '', dueDate: null },
  tasks,
  assumptions: [],
});

describe('진행률과 상태', () => {
  it('빈 프로젝트는 0%다', () => expect(getProgress([])).toBe(0));
  it('완료 가중치 1+2 / 전체 1+2+3은 50%다', () => {
    expect(
      getProgress([
        task({ weight: 1, status: 'DONE' }),
        task({ weight: 2, status: 'DONE' }),
        task({ weight: 3 }),
      ]),
    ).toBe(50);
  });
  it('부모의 완료 상태와 가중치를 중복 집계하지 않는다', () => {
    const parent = task({ status: 'DONE', weight: 3 });
    const tasks = [parent, task({ parentId: parent.id })];
    expect(getProgress(tasks)).toBe(0);
    expect(deriveTaskStatuses(tasks, now)[0]?.status).toBe('TODO');
    expect(getTaskProgress(tasks, parent.id)).toBe(0);
  });
  it.each([
    ['TODO', 'TODO', 'TODO'],
    ['TODO', 'DONE', 'IN_PROGRESS'],
    ['TODO', 'IN_PROGRESS', 'IN_PROGRESS'],
    ['DONE', 'DONE', 'DONE'],
  ] as const)('자식 %s/%s → 부모 %s', (a, b, expected) => {
    const parent = task();
    const tasks = [
      parent,
      task({ parentId: parent.id, status: a }),
      task({ parentId: parent.id, status: b }),
    ];
    expect(deriveTaskStatuses(tasks, now)[0]?.status).toBe(expected);
    expect(tasks[0]?.status).toBe('TODO');
  });
  it('마지막 자식 삭제 후 부모가 TODO로 초기화된다', () => {
    const parent = task({ status: 'DONE', completedAt: now });
    const child = task({ parentId: parent.id, status: 'DONE' });
    const result = softDeleteTask([parent, child], child.id, now);
    expect(result[0]).toMatchObject({ status: 'TODO', completedAt: null });
    expect(result[1]?.deletedAt).toEqual(now);
    expect(getProgress(result)).toBe(0);
  });
  it('메인 삭제 시 자식도 삭제되며 원본은 유지된다', () => {
    const parent = task();
    const child = task({ parentId: parent.id });
    const tasks = [parent, child];
    const deleted = softDeleteTask(tasks, parent.id, now);
    expect(deleted.every((item) => item.deletedAt !== null)).toBe(true);
    expect(getStats(deleted, '2026-11-20')).toMatchObject({
      progress: 0,
      todo: 0,
      done: 0,
    });
    expect(tasks.every((item) => item.deletedAt === null)).toBe(true);
    expect(softDeleteTask(deleted, parent.id, new Date())).toEqual(deleted);
  });
  it('삭제 자식은 상태 파생·가중치·통계에서 제외된다', () => {
    const parent = task();
    const tasks = [
      parent,
      task({ parentId: parent.id, status: 'DONE' }),
      task({ parentId: parent.id, deletedAt: now, weight: 3 }),
    ];
    expect(getProgress(tasks)).toBe(100);
    expect(deriveTaskStatuses(tasks, now)[0]?.status).toBe('DONE');
    expect(getStats(tasks, '2026-11-20')).toMatchObject({ done: 1, todo: 0 });
  });
  it('서울 날짜 경계와 당일 마감·완료·기한 없는 작업을 구별한다', () => {
    expect(getToday(new Date('2026-11-19T15:00:00Z'))).toBe('2026-11-20');
    const stats = getStats(
      [
        task({ dueDate: '2026-11-19' }),
        task({ dueDate: '2026-11-20' }),
        task({ dueDate: '2026-11-18', status: 'DONE' }),
        task(),
      ],
      '2026-11-20',
    );
    expect(stats).toMatchObject({ overdue: 1, todo: 3, done: 1 });
    expect(stats.upcoming).toHaveLength(1);
    expect(stats.upcoming[0]?.dueDate).toBe('2026-11-20');
  });
  it('다가오는 업무는 마감순 최대 5개다', () => {
    const tasks = Array.from({ length: 8 }, (_, i) =>
      task({ dueDate: `2026-11-${28 - i}` }),
    );
    expect(
      getStats(tasks, '2026-11-20').upcoming.map((item) => item.dueDate),
    ).toEqual([
      '2026-11-21',
      '2026-11-22',
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
    ]);
  });
  it('가중치 변경과 반올림을 반영한다', () => {
    const tasks = [task({ status: 'DONE' }), task({ weight: 2 })];
    expect(getProgress(tasks)).toBe(33);
    expect(getProgress([tasks[0]!, { ...tasks[1]!, weight: 1 }])).toBe(50);
  });
});

describe('상태 전환 경계', () => {
  it('완료된 메인에 첫 자식을 추가하면 자식 기준 상태로 바뀐다', () => {
    const parent = task({ status: 'DONE', completedAt: now });
    const result = deriveTaskStatuses(
      [parent, task({ parentId: parent.id })],
      now,
      [parent],
    );
    expect(result[0]).toMatchObject({ status: 'TODO', completedAt: null });
  });
  it('완료 시각은 유지하며 재개 시 제거한다', () => {
    const completedAt = new Date('2026-11-19T00:00:00Z');
    const done = task({ status: 'DONE', completedAt });
    expect(deriveTaskStatuses([done], now)[0]?.completedAt).toEqual(
      completedAt,
    );
    expect(
      deriveTaskStatuses([{ ...done, status: 'IN_PROGRESS' }], now)[0]
        ?.completedAt,
    ).toBeNull();
  });
});

describe('입력과 계층 검증', () => {
  it.each([
    '',
    '2026-02-29',
    '2026-11-31',
    '2026-1-01',
    '2026-11-20T00:00:00Z',
    '0000-01-01',
  ])('잘못된 날짜 %s를 거부한다', (date) => {
    expect(dateOnlySchema.safeParse(date).success).toBe(false);
  });
  it('윤년의 실제 날짜를 허용한다', () =>
    expect(dateOnlySchema.parse('2028-02-29')).toBe('2028-02-29'));
  it('부모 누락·자기참조·3단계·중복 ID를 거부한다', () => {
    const parent = task();
    const child = task({ parentId: parent.id });
    for (const tasks of [
      [task({ parentId: randomUUID() })],
      [{ ...parent, parentId: parent.id }],
      [parent, child, task({ parentId: child.id })],
      [parent, parent],
    ]) {
      expect(taskListSchema.safeParse(tasks).success).toBe(false);
    }
  });
  it('삭제된 부모 아래의 활성 자식을 거부한다', () => {
    const parent = task({ deletedAt: now });
    expect(
      taskListSchema.safeParse([parent, task({ parentId: parent.id })]).success,
    ).toBe(false);
  });
  it('삭제 포함 200개 제한을 지킨다', () => {
    const tasks = Array.from({ length: 200 }, () => task({ deletedAt: now }));
    expect(taskListSchema.safeParse(tasks).success).toBe(true);
    expect(taskListSchema.safeParse([...tasks, task()]).success).toBe(false);
  });
  it.each([0, 4, 1.5, '1'])('가중치 %s를 거부한다', (weight) =>
    expect(
      taskListSchema.safeParse([task(), { ...task(), weight }]).success,
    ).toBe(false),
  );
  it('프로젝트 생성에서 보호 필드를 제거한다', () => {
    const value = createProjectSchema.parse({
      title: ' 계획 ',
      ownerId: 'attacker',
      status: 'archived',
      version: 100,
      tasks: [{ ...draftTask(), status: 'DONE', id: 'fake' }],
    });
    expect(value.title).toBe('계획');
    expect(value).not.toHaveProperty('ownerId');
    expect(value).not.toHaveProperty('status');
    expect(value.tasks[0]).not.toHaveProperty('status');
    expect(value.tasks[0]).not.toHaveProperty('id');
  });
  it('수정에 버전이 필요하고 부모 변경은 거부한다', () => {
    expect(updateTaskSchema.safeParse({ title: '변경' }).success).toBe(false);
    expect(
      updateTaskSchema.safeParse({ expectedVersion: 0, parentId: null })
        .success,
    ).toBe(false);
    expect(
      updateTaskSchema.safeParse({ expectedVersion: -1, title: '변경' })
        .success,
    ).toBe(false);
  });
  it('가입 이메일 정규화와 비밀번호 최소 길이를 검증한다', () => {
    expect(
      registerSchema.parse({
        displayName: ' 이름 ',
        email: ' A@EXAMPLE.COM ',
        password: 'long-password',
      }).email,
    ).toBe('a@example.com');
    expect(
      registerSchema.safeParse({
        displayName: '이름',
        email: 'a@example.com',
        password: 'short',
      }).success,
    ).toBe(false);
  });
});

describe('AI 응답 데이터 계약 (외부 API 호출 없음)', () => {
  it('태스크 순서와 무관하게 부모를 찾고 정확히 60개를 허용한다', () => {
    expect(
      aiPlanResultSchema.safeParse(draft([draftTask('s1', 'm1'), draftTask()]))
        .success,
    ).toBe(true);
    expect(
      aiPlanResultSchema.safeParse(
        draft(Array.from({ length: 60 }, (_, i) => draftTask(`t${i}`))),
      ).success,
    ).toBe(true);
  });
  it('정상 2단계 초안을 허용한다', () =>
    expect(
      aiPlanResultSchema.safeParse(draft([draftTask(), draftTask('s1', 'm1')]))
        .success,
    ).toBe(true));
  it('부모 참조 오류·중복 tempId·3단계를 거부한다', () => {
    for (const tasks of [
      [draftTask('s1', 'missing')],
      [draftTask(), draftTask()],
      [draftTask(), draftTask('s1', 'm1'), draftTask('s2', 's1')],
    ]) {
      expect(aiPlanResultSchema.safeParse(draft(tasks)).success).toBe(false);
    }
  });
  it('61개와 빈 초안·형식 오류·AI 상태 주입을 거부한다', () => {
    expect(
      aiPlanResultSchema.safeParse(
        draft(Array.from({ length: 61 }, (_, i) => draftTask(`t${i}`))),
      ).success,
    ).toBe(false);
    expect(aiPlanResultSchema.safeParse(draft([])).success).toBe(false);
    expect(aiPlanResultSchema.safeParse({ kind: 'draft' }).success).toBe(false);
    expect(
      aiPlanResultSchema.safeParse({
        ...draft(),
        tasks: [{ ...draftTask(), status: 'DONE' }],
      }).success,
    ).toBe(false);
  });
  it('추가 질문 수와 중복 필드를 검증한다', () => {
    const question = { field: 'goal', question: '목표가 무엇인가요?' };
    expect(
      aiPlanResultSchema.safeParse({ kind: 'follow_up', questions: [question] })
        .success,
    ).toBe(true);
    expect(
      aiPlanResultSchema.safeParse({ kind: 'follow_up', questions: [] })
        .success,
    ).toBe(false);
    expect(
      aiPlanResultSchema.safeParse({
        kind: 'follow_up',
        questions: [question, question],
      }).success,
    ).toBe(false);
  });
});
