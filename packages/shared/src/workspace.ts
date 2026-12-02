import { z } from 'zod';
import type { ProjectDetail } from './schemas.js';
import { getToday } from './progress.js';
import { scheduleTaskSchema } from './schedule.js';

export const notificationKindSchema = z.enum([
  'invitation',
  'colleague',
  'message',
  'project',
]);
export type ProjectEvent = {
  id: string;
  recipientIds: string[];
  title: string;
  detail: string;
  href: string;
  createdAt: string;
};
export const notificationSchema = z.object({
  id: z.string(),
  kind: notificationKindSchema,
  title: z.string(),
  detail: z.string(),
  href: z.string().startsWith('/app/'),
  createdAt: z.string(),
  isRead: z.boolean(),
});
export const notificationsResponseSchema = z.object({
  data: z.object({
    items: z.array(notificationSchema).max(200),
    unread: z.number().int().nonnegative(),
    invitationUnread: z.number().int().nonnegative(),
    asOf: z.string(),
  }),
});
export const notificationReadSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('selected'),
    ids: z.array(z.string().min(1).max(200)).min(1).max(200),
  }),
  z.strictObject({ action: z.literal('all'), through: z.iso.datetime() }),
]);
export type NotificationItem = z.infer<typeof notificationSchema>;

export const priorityTaskSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectTitle: z.string(),
  title: z.string(),
  mainTitle: z.string().nullable(),
  status: z.enum(['TODO', 'IN_PROGRESS']),
  weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  assigneeId: z.string().nullable(),
  assigneeName: z.string().nullable(),
  dueDate: z.string().nullable(),
  dueSource: z.enum(['task', 'project', 'none']),
  priority: z.enum(['overdue', 'today', 'week', 'later', 'undated']),
});
export const dashboardResponseSchema = z.object({
  data: z.object({
    today: z.string(),
    projects: z.array(z.object({ id: z.string(), title: z.string() })),
    tasks: z.array(priorityTaskSchema),
    schedule: z.array(scheduleTaskSchema).default([]),
    approvals: z.array(
      z.object({
        projectId: z.string(),
        projectTitle: z.string(),
        count: z.number().int().nonnegative(),
      }),
    ),
    generatedAt: z.string(),
  }),
});
export function dashboardTasks(
  projects: readonly ProjectDetail[],
  today = getToday(),
) {
  const week = new Date(`${today}T00:00:00Z`);
  week.setUTCDate(week.getUTCDate() + 7);
  const weekEnd = week.toISOString().slice(0, 10);
  const rows = projects
    .filter((project) => project.status === 'active')
    .flatMap((project) => {
      const parents = new Set(project.tasks.map((task) => task.parentId));
      return project.tasks
        .filter((task) => task.status !== 'DONE' && !parents.has(task.id))
        .map((task) => {
          const dueDate = task.dueDate ?? project.dueDate;
          const priority =
            dueDate === null
              ? 'undated'
              : dueDate < today
                ? 'overdue'
                : dueDate === today
                  ? 'today'
                  : dueDate <= weekEnd
                    ? 'week'
                    : 'later';
          return priorityTaskSchema.parse({
            id: task.id,
            projectId: project.id,
            projectTitle: project.title,
            title: task.title,
            mainTitle:
              project.tasks.find((parent) => parent.id === task.parentId)
                ?.title ?? null,
            status: task.status,
            weight: task.weight,
            assigneeId: task.assigneeId ?? null,
            assigneeName: null,
            dueDate,
            dueSource: task.dueDate
              ? 'task'
              : project.dueDate
                ? 'project'
                : 'none',
            priority,
          });
        });
    });
  const order = { overdue: 0, today: 1, week: 2, later: 3, undated: 4 };
  return rows.sort(
    (a, b) =>
      order[a.priority] - order[b.priority] ||
      (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
      Number(b.status === 'IN_PROGRESS') - Number(a.status === 'IN_PROGRESS') ||
      b.weight - a.weight ||
      a.projectTitle.localeCompare(b.projectTitle, 'ko') ||
      a.id.localeCompare(b.id),
  );
}
export function batteryTier(value: number | null | undefined) {
  return value == null
    ? 'empty'
    : value >= 70
      ? 'green'
      : value >= 40
        ? 'yellow'
        : 'red';
}
