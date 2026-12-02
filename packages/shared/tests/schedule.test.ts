import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  planTaskSchedule,
  suggestedTaskStart,
  dashboardSchedule,
  ganttPlacement,
  ganttDateRange,
  shiftScheduleDate,
  type PublicTask,
  type ProjectDetail,
} from '../src/index.js';
it('간트 기본 범위는 오늘이 아닌 실제 미래·과거 일정과 한쪽 날짜를 포함한다', () => {
  const tasks = [
    { startDate: '2027-03-10', dueDate: '2027-03-14' },
    { startDate: '2027-03-15', dueDate: '2027-03-20' },
    { startDate: null, dueDate: '2027-03-24' },
  ];
  const range = ganttDateRange(tasks, '2026-12-01');
  expect(range.from).toBe('2027-03-09');
  expect(
    tasks.every(
      (task) => ganttPlacement(task, range.from, range.days) !== null,
    ),
  ).toBe(true);
  expect(
    ganttDateRange(
      [{ startDate: '2025-01-01', dueDate: '2025-01-02' }],
      '2026-12-01',
    ).from,
  ).toBe('2024-12-31');
  expect(
    ganttDateRange(
      [{ startDate: '9999-12-31', dueDate: '9999-12-31' }],
      '2026-12-01',
    ),
  ).toEqual({ from: '9999-12-30', days: 2 });
});
function task(patch: Partial<PublicTask> = {}): PublicTask {
  return {
    id: randomUUID(),
    parentId: null,
    title: '작업',
    description: '',
    weight: 1,
    order: 0,
    dueDate: null,
    status: 'TODO',
    source: 'manual',
    ...patch,
  };
}
const options = { startDate: '2026-12-01', daysPerTask: 2, keepExisting: true };
it('메인 순서와 하위 순서대로 윤년·연도 경계를 포함한 달력일을 배정한다', () => {
  const first = task({ order: 1, title: '첫 메인' }),
    second = task({ order: 2, title: '둘째 메인' });
  const a = task({ parentId: first.id, order: 2, title: '후속' }),
    b = task({ parentId: first.id, order: 1, title: '선행' }),
    c = task({ parentId: second.id, order: 0 });
  const result = planTaskSchedule([second, a, c, first, b], options);
  expect(
    result.items.map((item) => [item.id, item.startDate, item.dueDate]),
  ).toEqual([
    [b.id, '2026-12-01', '2026-12-02'],
    [a.id, '2026-12-03', '2026-12-04'],
    [c.id, '2026-12-05', '2026-12-06'],
  ]);
  expect(shiftScheduleDate('2028-02-28', 1)).toBe('2028-02-29');
  expect(shiftScheduleDate('2026-12-31', 1)).toBe('2027-01-01');
});
it('기존 날짜·완료 작업은 유지하고 날짜 일부만 있는 기존 작업도 유효하게 보완한다', () => {
  const main = task();
  const done = task({
    parentId: main.id,
    status: 'DONE',
    dueDate: '2026-12-31',
    order: 0,
  });
  const fixed = task({
    parentId: main.id,
    startDate: '2026-12-01',
    dueDate: '2026-12-03',
    order: 1,
  });
  const dueOnly = task({ parentId: main.id, dueDate: '2026-12-02', order: 2 });
  const startOnly = task({
    parentId: main.id,
    startDate: '2026-12-10',
    order: 3,
  });
  const items = planTaskSchedule(
    [main, done, fixed, dueOnly, startOnly],
    options,
  );
  expect(items.skippedCompleted).toBe(1);
  expect(items.items[0]).toMatchObject({
    changed: false,
    startDate: '2026-12-01',
    dueDate: '2026-12-03',
  });
  expect(items.items[1]).toMatchObject({
    startDate: '2026-12-01',
    dueDate: '2026-12-02',
  });
  expect(items.items[2]).toMatchObject({
    startDate: '2026-12-10',
    dueDate: '2026-12-11',
  });
  expect(items.warnings.length).toBeGreaterThan(0);
  expect(done.dueDate).toBe('2026-12-31');
});
it('재배정은 명시적이며 난이도와 소요일은 별개이고 마감 초과를 경고한다', () => {
  const main = task(),
    child = task({
      parentId: main.id,
      weight: 3,
      startDate: '2026-10-01',
      dueDate: '2026-10-20',
    });
  const result = planTaskSchedule(
    [main, child],
    { ...options, keepExisting: false, daysPerTask: 1 },
    '2026-11-30',
  );
  expect(result.items[0]).toMatchObject({
    startDate: '2026-12-01',
    dueDate: '2026-12-01',
  });
  expect(result.warnings.join()).toContain('프로젝트 마감일');
  expect(suggestedTaskStart([main, child], main.id, 2, '2026-10-05')).toBe(
    '2026-10-21',
  );
  const undated = task({ parentId: main.id, order: 1 });
  expect(
    suggestedTaskStart([main, child, undated], main.id, 2, '2026-10-05'),
  ).toBe('2026-10-05');
});
it('하위가 없거나 모두 완료된 메인의 미래 날짜는 다른 하위의 시작일을 밀지 않는다', () => {
  const standalone = task({ startDate: '2030-01-01' }),
    main = task({ order: 1 }),
    child = task({ parentId: main.id });
  expect(
    planTaskSchedule([standalone, main, child], options).items[0]?.startDate,
  ).toBe('2026-12-01');
});
it('간트는 양끝 날짜 포함·기간 경계 절단·한쪽 날짜의 점·미정 구분을 보존한다', () => {
  expect(
    ganttPlacement(
      { startDate: '2026-11-30', dueDate: '2026-12-02' },
      '2026-12-01',
      7,
    ),
  ).toMatchObject({ left: 0, width: 2, clippedStart: true, partial: false });
  expect(
    ganttPlacement({ startDate: null, dueDate: '2026-12-03' }, '2026-12-01', 7),
  ).toMatchObject({ left: 2, width: 1, partial: true });
  expect(
    ganttPlacement({ startDate: null, dueDate: null }, '2026-12-01', 7),
  ).toBeNull();
  expect(
    ganttPlacement(
      { startDate: '2026-12-09', dueDate: '2026-12-10' },
      '2026-12-01',
      7,
    ),
  ).toBeNull();
});
it('대시보드 일정은 활성 프로젝트의 리프만 표시하고 완료 일정을 포함하며 프로젝트 마감으로 기간을 만들지 않는다', () => {
  const main = task(),
    child = task({ parentId: main.id, status: 'DONE' });
  const project = {
    id: 'a'.repeat(24),
    title: '프로젝트',
    status: 'active',
    dueDate: '2026-12-30',
    tasks: [main, child],
  } as ProjectDetail;
  const rows = dashboardSchedule([project, { ...project, status: 'archived' }]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: child.id,
    status: 'DONE',
    startDate: null,
    dueDate: null,
  });
});
