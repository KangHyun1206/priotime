import type { PublicTask, TaskStatus } from '@priotime/shared';

export type StatusFilter = TaskStatus | 'all';
export function visibleTaskGroups(
  tasks: readonly PublicTask[],
  search: string,
  status: StatusFilter,
  pinnedId?: string,
) {
  const text = search.trim().toLocaleLowerCase('ko-KR');
  const matches = (task: PublicTask) =>
    task.id === pinnedId ||
    ((status === 'all' || task.status === status) &&
      task.title.toLocaleLowerCase('ko-KR').includes(text));
  const sorted = [...tasks].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );
  return sorted
    .filter((task) => task.parentId === null)
    .map((parent) => {
      const allChildren = sorted.filter((task) => task.parentId === parent.id);
      const children =
        matches(parent) && status === 'all'
          ? allChildren
          : allChildren.filter(matches);
      return { parent, children, allChildren };
    })
    .filter(({ parent, children }) => matches(parent) || children.length > 0);
}
export function childProgress(children: readonly PublicTask[]): number {
  const total = children.reduce((sum, task) => sum + task.weight, 0);
  const done = children
    .filter((task) => task.status === 'DONE')
    .reduce((sum, task) => sum + task.weight, 0);
  return total ? Math.round((done / total) * 100) : 0;
}
