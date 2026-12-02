import { z } from 'zod';
import {
  dateOnlySchema,
  taskStatusSchema,
  type PublicTask,
  type ProjectDetail,
} from './schemas.js';

const DAY = 86400000;
export function scheduleDay(date: string) {
  return Date.parse(`${date}T00:00:00Z`) / DAY;
}
export function shiftScheduleDate(date: string, days: number) {
  const result = new Date((scheduleDay(date) + days) * DAY)
    .toISOString()
    .split('T')[0]!;
  if (!dateOnlySchema.safeParse(result).success)
    throw new Error(
      '일정이 지원하는 날짜 범위를 벗어났습니다. 시작일이나 소요일을 줄여주세요.',
    );
  return result;
}
const byOrder = (a: PublicTask, b: PublicTask) =>
  a.order - b.order || a.id.localeCompare(b.id);
export const scheduleInputSchema = z.strictObject({
  startDate: dateOnlySchema,
  daysPerTask: z.number().int().min(1).max(365),
  keepExisting: z.boolean().default(true),
});
export const scheduleRequestSchema = scheduleInputSchema.extend({
  expectedVersion: z.number().int().nonnegative(),
});
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

export function suggestedTaskStart(
  tasks: readonly PublicTask[],
  parentId: string,
  order: number,
  today: string,
) {
  const previous = tasks
    .filter((task) => task.parentId === parentId && task.order < order)
    .sort(byOrder)
    .at(-1);
  const parent = tasks.find((task) => task.id === parentId);
  return [
    today,
    parent?.startDate ?? today,
    previous?.dueDate ? shiftScheduleDate(previous.dueDate, 1) : today,
  ]
    .sort()
    .at(-1)!;
}

/** Calendar days are planning dates, not an estimate inferred from difficulty. */
export function planTaskSchedule(
  tasks: readonly PublicTask[],
  input: ScheduleInput,
  projectDueDate?: string | null,
) {
  const options = scheduleInputSchema.parse(input);
  let cursor = options.startDate;
  const warnings: string[] = [];
  const parents = [...tasks]
    .filter((task) => task.parentId === null)
    .sort(byOrder);
  const items = parents.flatMap((parent) => {
    const children = [...tasks]
      .filter((task) => task.parentId === parent.id && task.status !== 'DONE')
      .sort(byOrder);
    if (!children.length) return [];
    if (parent.startDate && parent.startDate > cursor)
      cursor = parent.startDate;
    return children.map((task) => {
      const oldStart = task.startDate ?? null;
      const oldDue = task.dueDate;
      let startDate = cursor;
      let dueDate: string;
      if (options.keepExisting && oldStart) {
        startDate = oldStart;
        dueDate =
          oldDue ?? shiftScheduleDate(startDate, options.daysPerTask - 1);
      } else if (options.keepExisting && oldDue) {
        dueDate = oldDue;
        const candidate = shiftScheduleDate(dueDate, 1 - options.daysPerTask);
        startDate =
          dueDate < cursor ? candidate : [cursor, candidate].sort().at(-1)!;
      } else {
        dueDate = shiftScheduleDate(startDate, options.daysPerTask - 1);
      }
      if (startDate > dueDate)
        throw new Error(`${task.title}: 시작일은 마감일보다 늦을 수 없습니다.`);
      if (startDate < cursor)
        warnings.push(
          `${task.title}: 기존 일정이 앞 작업 또는 배정 시작일보다 이릅니다. 기존 날짜는 유지됩니다.`,
        );
      if (projectDueDate && dueDate > projectDueDate)
        warnings.push(
          `${task.title}: 프로젝트 마감일(${projectDueDate})을 넘습니다.`,
        );
      if (parent.dueDate && dueDate > parent.dueDate)
        warnings.push(
          `${task.title}: 메인 작업 마감일(${parent.dueDate})을 넘습니다.`,
        );
      const next = shiftScheduleDate(dueDate, 1);
      if (next > cursor) cursor = next;
      return {
        id: task.id,
        title: task.title,
        mainTitle: parent.title,
        startDate,
        dueDate,
        oldStart,
        oldDue,
        changed: oldStart !== startDate || oldDue !== dueDate,
      };
    });
  });
  return {
    items,
    warnings,
    skippedCompleted: tasks.filter(
      (task) => task.parentId !== null && task.status === 'DONE',
    ).length,
  };
}

export const scheduleTaskSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectTitle: z.string(),
  mainTitle: z.string().nullable(),
  title: z.string(),
  status: taskStatusSchema,
  assigneeId: z.string().nullable(),
  startDate: dateOnlySchema.nullable(),
  dueDate: dateOnlySchema.nullable(),
});
export type ScheduleTask = z.infer<typeof scheduleTaskSchema>;
/** Fit actual task dates instead of opening an unrelated eight-week window. */
export function ganttDateRange(
  tasks: readonly Pick<ScheduleTask, 'startDate' | 'dueDate'>[],
  today: string,
) {
  const dates = tasks
    .flatMap((task) => [task.startDate, task.dueDate])
    .filter((date): date is string => date !== null)
    .sort();
  const first = dates[0] ?? today;
  const last = dates.at(-1) ?? today;
  const from = first === '0001-01-01' ? first : shiftScheduleDate(first, -1);
  const remaining = scheduleDay('9999-12-31') - scheduleDay(from) + 1;
  const days = Math.min(
    366,
    remaining,
    Math.max(7, scheduleDay(last) - scheduleDay(from) + 2),
  );
  return { from, days };
}
export function dashboardSchedule(
  projects: readonly ProjectDetail[],
): ScheduleTask[] {
  return projects
    .filter((project) => project.status === 'active')
    .flatMap((project) => {
      const parents = new Set(project.tasks.map((task) => task.parentId));
      const parentOrder = new Map(
        project.tasks
          .filter((task) => task.parentId === null)
          .sort(byOrder)
          .map((task, index) => [task.id, index]),
      );
      const ordered = [...project.tasks].sort(
        (a, b) =>
          (parentOrder.get(a.parentId ?? a.id) ?? 0) -
            (parentOrder.get(b.parentId ?? b.id) ?? 0) || byOrder(a, b),
      );
      return ordered
        .filter((task) => !parents.has(task.id))
        .map((task) =>
          scheduleTaskSchema.parse({
            id: task.id,
            projectId: project.id,
            projectTitle: project.title,
            title: task.title,
            mainTitle:
              project.tasks.find((parent) => parent.id === task.parentId)
                ?.title ?? null,
            status: task.status,
            assigneeId: task.assigneeId ?? null,
            startDate: task.startDate ?? null,
            dueDate: task.dueDate,
          }),
        );
    });
}

/** Partial dates are markers, never invented task durations. Right edge is exclusive. */
export function ganttPlacement(
  task: Pick<ScheduleTask, 'startDate' | 'dueDate'>,
  from: string,
  days: number,
) {
  const start = task.startDate ?? task.dueDate;
  const end = task.dueDate ?? task.startDate;
  if (!start || !end) return null;
  const left = scheduleDay(start) - scheduleDay(from);
  const right = scheduleDay(end) - scheduleDay(from) + 1;
  if (right <= 0 || left >= days || right <= left) return null;
  return {
    left: Math.max(0, left),
    width: Math.min(days, right) - Math.max(0, left),
    partial: !task.startDate || !task.dueDate,
    clippedStart: left < 0,
    clippedEnd: right > days,
  };
}
