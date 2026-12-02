import { z } from 'zod';
import { handleSchema } from './collaboration.js';

export const MAX_TASKS = 200;
export const MAX_AI_TASKS = 60;
export const dateOnlySchema = z.string().refine((value) => {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000'))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}, '실제 존재하는 YYYY-MM-DD 날짜를 입력하세요.');
export const taskStatusSchema = z.enum(['TODO', 'IN_PROGRESS', 'DONE']);
export const weightSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export const taskSourceSchema = z.enum(['manual', 'ai']);
export const projectStatusSchema = z.enum(['active', 'archived', 'completed']);
export const taskIdSchema = z.uuid({ version: 'v4' });
const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);
const titleSchema = z.string().trim().min(1, '제목을 입력하세요.').max(120);
const descriptionSchema = z.string().max(2000);
const orderSchema = z.number().int();
const versionSchema = z.number().int().nonnegative();
const temporaryIdSchema = z.string().trim().min(1).max(100);

const taskFields = {
  title: titleSchema,
  description: descriptionSchema,
  weight: weightSchema,
  startDate: dateOnlySchema.nullable().optional(),
  dueDate: dateOnlySchema.nullable(),
  order: orderSchema,
};
const projectFields = {
  title: z.string().trim().min(1, '프로젝트 이름을 입력하세요.').max(100),
  description: descriptionSchema,
  dueDate: dateOnlySchema.nullable(),
};

/** DB 내부 날짜는 Date, API의 날짜 전용 값은 YYYY-MM-DD 문자열입니다. */
export const taskSchema = z.object({
  ...taskFields,
  id: taskIdSchema,
  parentId: taskIdSchema.nullable(),
  status: taskStatusSchema,
  source: taskSourceSchema,
  assigneeId: objectIdSchema.nullable().optional(),
  deletedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  completedAt: z.date().nullable(),
});
export type Task = z.infer<typeof taskSchema>;

type TreeNode = { id: string; parentId: string | null; deleted?: boolean };
/** 전체 ID는 삭제 이력을 포함해 유일해야 하며, 활성 자식의 부모는 활성 메인이어야 합니다. */
function checkTree(
  nodes: TreeNode[],
  ctx: z.RefinementCtx,
  idField: string,
  parentField: string,
) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  nodes.forEach((node, index) => {
    if (seen.has(node.id))
      ctx.addIssue({
        code: 'custom',
        path: [index, idField],
        message: '작업 ID가 중복됩니다.',
      });
    seen.add(node.id);
    if (node.parentId === null) return;
    const parent = byId.get(node.parentId);
    if (
      !parent ||
      node.parentId === node.id ||
      parent.parentId !== null ||
      (!node.deleted && parent.deleted)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: [index, parentField],
        message:
          '하위 작업의 부모는 같은 프로젝트의 삭제되지 않은 메인 작업이어야 합니다.',
      });
    }
  });
}
export const taskListSchema = z
  .array(taskSchema)
  .max(MAX_TASKS)
  .superRefine((tasks, ctx) => {
    tasks.forEach((task, index) => {
      if (task.startDate && task.dueDate && task.startDate > task.dueDate)
        ctx.addIssue({
          code: 'custom',
          path: [index, 'startDate'],
          message: '시작일은 마감일보다 늦을 수 없습니다.',
        });
    });
    checkTree(
      tasks.map((task) => ({
        id: task.id,
        parentId: task.parentId,
        deleted: task.deletedAt !== null,
      })),
      ctx,
      'id',
      'parentId',
    );
  });

export const initialTaskSchema = z.object({
  ...taskFields,
  description: descriptionSchema.default(''),
  weight: weightSchema.default(1),
  dueDate: dateOnlySchema.nullable().default(null),
  order: orderSchema.default(0),
  tempId: temporaryIdSchema,
  parentTempId: temporaryIdSchema.nullable(),
  source: taskSourceSchema.default('manual'),
});
export const initialTaskListSchema = z
  .array(initialTaskSchema)
  .max(MAX_TASKS)
  .superRefine((tasks, ctx) => {
    tasks.forEach((task, index) => {
      if (task.startDate && task.dueDate && task.startDate > task.dueDate)
        ctx.addIssue({
          code: 'custom',
          path: [index, 'startDate'],
          message: '시작일은 마감일보다 늦을 수 없습니다.',
        });
    });
    checkTree(
      tasks.map((task) => ({ id: task.tempId, parentId: task.parentTempId })),
      ctx,
      'tempId',
      'parentTempId',
    );
  });
export const createProjectSchema = z.object({
  ...projectFields,
  description: descriptionSchema.default(''),
  dueDate: dateOnlySchema.nullable().default(null),
  tasks: initialTaskListSchema.default([]),
});
export const expectedVersionSchema = z.strictObject({
  expectedVersion: versionSchema,
});
export const updateProjectSchema = z.strictObject({
  title: projectFields.title.optional(),
  description: descriptionSchema.optional(),
  dueDate: dateOnlySchema.nullable().optional(),
  status: z.enum(['active', 'archived']).optional(),
  expectedVersion: versionSchema,
});
export const createTaskSchema = z.strictObject({
  ...taskFields,
  description: descriptionSchema.default(''),
  weight: weightSchema.default(1),
  dueDate: dateOnlySchema.nullable().default(null),
  order: orderSchema.default(0),
  parentId: taskIdSchema.nullable(),
  expectedVersion: versionSchema,
});
export const updateTaskSchema = z.strictObject({
  title: titleSchema.optional(),
  description: descriptionSchema.optional(),
  weight: weightSchema.optional(),
  startDate: dateOnlySchema.nullable().optional(),
  dueDate: dateOnlySchema.nullable().optional(),
  order: orderSchema.optional(),
  status: taskStatusSchema.optional(),
  expectedVersion: versionSchema,
});

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, '이메일은 254자 이내로 입력하세요.')
  .pipe(z.email({ error: '올바른 이메일 주소를 입력하세요.' }));
const displayNameSchema = z
  .string()
  .trim()
  .min(1, '이름을 입력하세요.')
  .max(40, '이름은 40자 이내로 입력하세요.');
const passwordSchema = z
  .string()
  .min(10, '비밀번호는 10자 이상 입력하세요.')
  .max(128, '비밀번호는 128자 이내로 입력하세요.');
export const csrfResponseSchema = z.object({
  data: z.object({ csrfToken: z.string().regex(/^[a-f0-9]{64}$/) }),
});
export const registerSchema = z.object({
  handle: handleSchema.optional(),
  email: emailSchema,
  displayName: displayNameSchema,
  password: passwordSchema,
});
export const loginSchema = z.object({
  email: emailSchema,
  // Older accounts predate the current signup policy.
  password: z
    .string()
    .min(1, '비밀번호를 입력하세요.')
    .max(128, '비밀번호는 128자 이내로 입력하세요.'),
});
export const publicUserSchema = z.object({
  handle: handleSchema.optional(),
  id: objectIdSchema,
  email: emailSchema,
  displayName: displayNameSchema,
});
export const userResponseSchema = z.object({ data: publicUserSchema });

export const taskResponseSchema = z.object({
  ...taskFields,
  id: taskIdSchema,
  parentId: taskIdSchema.nullable(),
  status: taskStatusSchema,
  source: taskSourceSchema,
  assigneeId: objectIdSchema.nullable().optional(),
});
export const statsSchema = z.object({
  progress: z.number().int().min(0).max(100),
  todo: z.number().int().nonnegative(),
  inProgress: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  overdue: z.number().int().nonnegative(),
  upcoming: z.array(taskResponseSchema).max(5),
});
export const projectSummarySchema = z.object({
  ...projectFields,
  id: objectIdSchema,
  status: projectStatusSchema,
  version: versionSchema,
  stats: statsSchema,
  pmId: objectIdSchema.optional(),
  pendingApprovalCount: z.number().int().nonnegative().optional(),
  completedAt: z.string().nullable().optional(),
});
export const projectResponseSchema = z.object({
  data: projectSummarySchema.extend({
    tasks: z.array(taskResponseSchema).max(MAX_TASKS),
  }),
});
export const projectListResponseSchema = z.object({
  data: z.array(projectSummarySchema),
});

export const aiFieldSchema = z.enum([
  'goal',
  'deliverables',
  'scope',
  'deadline',
  'constraints',
]);
const aiTaskSchema = z
  .strictObject({
    ...taskFields,
    tempId: temporaryIdSchema,
    parentTempId: temporaryIdSchema.nullable(),
  })
  .omit({ startDate: true });
const aiTasksSchema = z
  .array(aiTaskSchema)
  .min(1)
  .max(MAX_AI_TASKS)
  .superRefine((tasks, ctx) => {
    checkTree(
      tasks.map((task) => ({ id: task.tempId, parentId: task.parentTempId })),
      ctx,
      'tempId',
      'parentTempId',
    );
  });
export const aiPlanResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('follow_up'),
    questions: z
      .array(
        z.strictObject({
          field: aiFieldSchema,
          question: z.string().trim().min(1).max(300),
        }),
      )
      .min(1)
      .max(3)
      .superRefine((questions, ctx) => {
        if (new Set(questions.map((q) => q.field)).size !== questions.length)
          ctx.addIssue({
            code: 'custom',
            message: '같은 항목을 중복 질문할 수 없습니다.',
          });
      }),
  }),
  z.strictObject({
    kind: z.literal('draft'),
    project: z.strictObject(projectFields),
    tasks: aiTasksSchema,
    assumptions: z.array(z.string().trim().min(1).max(500)).max(20),
  }),
]);
export const aiPlanRequestSchema = z.strictObject({
  idea: z.string().trim().min(30).max(3000),
  known: z
    .strictObject({
      goal: z.string().max(1000).optional(),
      deliverables: z.string().max(1000).optional(),
      scope: z.string().max(1000).optional(),
      constraints: z.string().max(1000).optional(),
      deadline: dateOnlySchema.nullable().optional(),
    })
    .default({}),
  answers: z
    .array(
      z.strictObject({ field: aiFieldSchema, answer: z.string().max(1000) }),
    )
    .max(6)
    .default([]),
  round: z.union([z.literal(0), z.literal(1), z.literal(2)]),
});
export type InitialTask = z.infer<typeof initialTaskSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type ProjectStats = z.infer<typeof statsSchema>;
export type AiPlanResult = z.infer<typeof aiPlanResultSchema>;
export type AiPlanRequest = z.infer<typeof aiPlanRequestSchema>;
export type PublicUser = z.infer<typeof publicUserSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ProjectResponse = z.infer<typeof projectResponseSchema>;
export type ProjectDetail = ProjectResponse['data'];
export type ProjectSummary = z.infer<typeof projectSummarySchema>;
export type PublicTask = z.infer<typeof taskResponseSchema>;
