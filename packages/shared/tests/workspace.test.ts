import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { dashboardTasks, batteryTier } from '../src/workspace.js';
import type { PublicTask, ProjectDetail } from '../src/schemas.js';
function task(overrides: Partial<PublicTask> = {}): PublicTask {
  return {
    id: randomUUID(),
    parentId: null,
    title: '할 일',
    description: '',
    status: 'TODO',
    weight: 1,
    dueDate: null,
    order: 0,
    source: 'manual',
    ...overrides,
  };
}
function project(
  tasks: PublicTask[],
  overrides: Partial<ProjectDetail> = {},
): ProjectDetail {
  return {
    id: 'a'.repeat(24),
    title: '프로젝트',
    description: '',
    dueDate: null,
    status: 'active',
    version: 0,
    stats: {
      progress: 0,
      todo: tasks.length,
      inProgress: 0,
      done: 0,
      overdue: 0,
      upcoming: [],
    },
    tasks,
    ...overrides,
  };
}
describe('여러 프로젝트 우선순위·배터리 표시 기준', () => {
  it('지연→오늘→7일→이후→미정 순이며 하위가 있는 메인과 완료·비활성 프로젝트는 제외한다', () => {
    const main = task({ title: '메인' });
    const rows = dashboardTasks(
      [
        project([
          main,
          task({ title: '오늘', parentId: main.id, dueDate: '2026-11-29' }),
          task({ title: '미정' }),
          task({ title: '지연', dueDate: '2026-11-28' }),
          task({ title: '7일', dueDate: '2026-12-06' }),
          task({ title: '이후', dueDate: '2026-12-07' }),
          task({ title: '완료', status: 'DONE' }),
        ]),
        project([task({ title: '보관됨' })], { status: 'archived' }),
        project([task({ title: '종료됨' })], { status: 'completed' }),
      ],
      '2026-11-29',
    );
    expect(rows.map((row) => row.title)).toEqual([
      '지연',
      '오늘',
      '7일',
      '이후',
      '미정',
    ]);
  });
  it('프로젝트 마감은 출처를 구분하고 같은 마감이면 진행 중·난이도 높은 작업이 먼저 온다', () => {
    const rows = dashboardTasks(
      [
        project(
          [
            task({ title: '쉬운 할 일' }),
            task({ title: '어려운 할 일', weight: 3 }),
            task({ title: '진행 중', status: 'IN_PROGRESS' }),
            task({ title: '직접 마감', dueDate: '2026-11-30' }),
          ],
          { dueDate: '2026-11-29' },
        ),
      ],
      '2026-11-29',
    );
    expect(rows.map((row) => row.title)).toEqual([
      '진행 중',
      '어려운 할 일',
      '쉬운 할 일',
      '직접 마감',
    ]);
    expect(rows[0]).toMatchObject({
      dueDate: '2026-11-29',
      dueSource: 'project',
    });
    expect(rows[3]!.dueSource).toBe('task');
  });
  it('무평가·0%를 구분하고 40·70 경계에서 색상 등급을 나눈다', () => {
    expect(batteryTier(null)).toBe('empty');
    expect(batteryTier(undefined)).toBe('empty');
    expect(batteryTier(0)).toBe('red');
    expect(batteryTier(39)).toBe('red');
    expect(batteryTier(40)).toBe('yellow');
    expect(batteryTier(69)).toBe('yellow');
    expect(batteryTier(70)).toBe('green');
    expect(batteryTier(100)).toBe('green');
  });
});
