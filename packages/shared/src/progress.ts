import {
  dateOnlySchema,
  type Task,
  type TaskStatus,
  type ProjectStats,
} from './schemas.js';

export function getActiveTasks(tasks: readonly Task[]): Task[] {
  return tasks.filter((task) => task.deletedAt === null);
}
export function getLeafTasks(tasks: readonly Task[]): Task[] {
  const active = getActiveTasks(tasks);
  const parents = new Set(active.map((task) => task.parentId));
  return active.filter((task) => !parents.has(task.id));
}
export function getProgress(tasks: readonly Task[]): number {
  const leaves = getLeafTasks(tasks);
  const total = leaves.reduce((sum, task) => sum + task.weight, 0);
  const done = leaves
    .filter((task) => task.status === 'DONE')
    .reduce((sum, task) => sum + task.weight, 0);
  return total === 0 ? 0 : Math.round((done / total) * 100);
}
export function getTaskProgress(
  tasks: readonly Task[],
  taskId: string,
): number {
  const target = tasks.find(
    (task) => task.id === taskId && task.deletedAt === null,
  );
  if (!target) return 0;
  const children = getActiveTasks(tasks).filter(
    (task) => task.parentId === taskId,
  );
  return getProgress(children.length ? children : [target]);
}

/** previous는 마지막 자식 삭제 시 부모의 TODO 초기화 판정에 사용합니다. */
export function deriveTaskStatuses(
  tasks: readonly Task[],
  now = new Date(),
  previous: readonly Task[] = [],
): Task[] {
  const active = getActiveTasks(tasks);
  const oldParents = new Set(
    getActiveTasks(previous).map((task) => task.parentId),
  );
  return tasks.map((task) => {
    if (task.deletedAt !== null) return { ...task };
    const children = active.filter((child) => child.parentId === task.id);
    let status: TaskStatus = task.status;
    if (children.length) {
      status = children.every((child) => child.status === 'DONE')
        ? 'DONE'
        : children.some((child) => child.status !== 'TODO')
          ? 'IN_PROGRESS'
          : 'TODO';
    } else if (oldParents.has(task.id)) status = 'TODO';
    const completedAt = status === 'DONE' ? (task.completedAt ?? now) : null;
    return {
      ...task,
      weight: children.length
        ? (Math.max(...children.map((child) => child.weight)) as 1 | 2 | 3)
        : task.weight,
      status,
      completedAt,
      updatedAt:
        status !== task.status || completedAt !== task.completedAt
          ? now
          : task.updatedAt,
    };
  });
}

export function softDeleteTask(
  tasks: readonly Task[],
  taskId: string,
  now = new Date(),
): Task[] {
  const target = tasks.find((task) => task.id === taskId);
  if (!target) throw new Error('삭제할 작업이 없습니다.');
  if (target.deletedAt !== null) return tasks.map((task) => ({ ...task }));
  const deleted = tasks.map((task) =>
    task.deletedAt === null && (task.id === taskId || task.parentId === taskId)
      ? { ...task, deletedAt: now, updatedAt: now }
      : { ...task },
  );
  return deriveTaskStatuses(deleted, now, tasks);
}

export function getToday(now = new Date(), timeZone = 'Asia/Seoul'): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((entry) => entry.type === type)?.value;
  return dateOnlySchema.parse(
    `${part('year')}-${part('month')}-${part('day')}`,
  );
}
export function getStats(
  tasks: readonly Task[],
  today = getToday(),
): ProjectStats {
  dateOnlySchema.parse(today);
  const leaves = getLeafTasks(tasks);
  const unfinished = leaves.filter((task) => task.status !== 'DONE');
  const upcoming = unfinished
    .filter((task) => task.dueDate !== null && task.dueDate >= today)
    .sort(
      (a, b) =>
        a.dueDate!.localeCompare(b.dueDate!) ||
        a.order - b.order ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 5)
    .map(
      ({
        id,
        parentId,
        title,
        description,
        status,
        weight,
        dueDate,
        order,
        source,
      }) => ({
        id,
        parentId,
        title,
        description,
        status,
        weight,
        dueDate,
        order,
        source,
      }),
    );
  return {
    progress: getProgress(tasks),
    todo: leaves.filter((task) => task.status === 'TODO').length,
    inProgress: leaves.filter((task) => task.status === 'IN_PROGRESS').length,
    done: leaves.filter((task) => task.status === 'DONE').length,
    overdue: unfinished.filter(
      (task) => task.dueDate !== null && task.dueDate < today,
    ).length,
    upcoming,
  };
}
