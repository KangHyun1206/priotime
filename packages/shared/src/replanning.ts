import { z } from 'zod';
import {
  dateOnlySchema,
  taskIdSchema,
  weightSchema,
  type PublicTask,
} from './schemas.js';

export const replanProjectSchema = z.strictObject({
  title: z.string().trim().min(1).max(100),
  description: z.string().max(2000),
  dueDate: dateOnlySchema.nullable(),
});
const fields = {
  title: z.string().trim().min(1).max(120),
  description: z.string().max(2000),
  weight: weightSchema,
  dueDate: dateOnlySchema.nullable(),
};
const reason = z.string().trim().min(1).max(500);
export const replanChangeSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('add'),
    ref: z.string().regex(/^new_[a-zA-Z0-9_]{1,50}$/),
    parentRef: z.string().max(60).nullable(),
    ...fields,
    reason,
  }),
  z.strictObject({
    action: z.literal('update'),
    taskId: taskIdSchema,
    ...fields,
    reason,
  }),
  z.strictObject({ action: z.literal('remove'), taskId: taskIdSchema, reason }),
]);
export const replanResultSchema = z.strictObject({
  summary: z.string().trim().min(1).max(1500),
  project: replanProjectSchema,
  changes: z.array(replanChangeSchema).max(30),
  warnings: z.array(z.string().trim().min(1).max(500)).max(10),
});
export const replanRequestSchema = z.strictObject({
  instruction: z
    .string()
    .trim()
    .min(10, '바꾸려는 방향을 10자 이상 설명하세요.')
    .max(3000),
  expectedVersion: z.number().int().nonnegative(),
});
export const applyReplanSchema = z
  .strictObject({
    expectedVersion: z.number().int().nonnegative(),
    project: replanProjectSchema.optional(),
    changes: z.array(replanChangeSchema).max(30),
  })
  .refine(
    (value) => value.project !== undefined || value.changes.length > 0,
    '반영할 변경을 선택하세요.',
  );
export type ReplanChange = z.infer<typeof replanChangeSchema>;
export type ReplanResult = z.infer<typeof replanResultSchema>;
export type ApplyReplan = z.infer<typeof applyReplanSchema>;

/** 모델 제안과 사용자가 선택한 부분집합 모두에 적용합니다. 영구 ID·완료 이력·2단계를 보존합니다. */
export function replanProblems(
  tasks: readonly PublicTask[],
  changes: readonly ReplanChange[],
  storedTaskCount = tasks.length,
): string[] {
  const problems: string[] = [];
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const additions = changes.filter((change) => change.action === 'add');
  const newByRef = new Map(additions.map((change) => [change.ref, change]));
  if (newByRef.size !== additions.length)
    problems.push('새 작업의 참조가 중복됩니다.');
  if (storedTaskCount + additions.length > 200)
    problems.push('삭제 이력을 포함한 프로젝트 작업 200개 한도를 초과합니다.');
  const targets = changes.filter((change) => change.action !== 'add');
  if (new Set(targets.map((change) => change.taskId)).size !== targets.length)
    problems.push('같은 작업을 여러 번 변경할 수 없습니다.');
  const removed = new Set(
    changes
      .filter((change) => change.action === 'remove')
      .map((change) => change.taskId),
  );
  for (const change of targets) {
    const task = byId.get(change.taskId);
    if (!task) {
      problems.push('현재 프로젝트에 없는 작업을 변경할 수 없습니다.');
      continue;
    }
    if (
      change.action === 'update' &&
      task.startDate &&
      change.dueDate &&
      change.dueDate < task.startDate
    )
      problems.push(
        `‘${task.title}’의 마감일은 기존 시작일보다 이를 수 없습니다.`,
      );
    if (task.status === 'DONE')
      problems.push(`완료 작업 ‘${task.title}’은 AI 변경에서 보호됩니다.`);
    if (task.parentId && removed.has(task.parentId))
      problems.push('제외하는 메인의 하위 작업을 중복 변경할 수 없습니다.');
    if (
      change.action === 'remove' &&
      tasks.some(
        (child) => child.parentId === task.id && child.status === 'DONE',
      )
    )
      problems.push(
        `‘${task.title}’에 완료한 하위 작업이 있어 제외할 수 없습니다.`,
      );
  }
  for (const change of additions) {
    if (change.parentRef === null) continue;
    const parent = byId.get(change.parentRef);
    const newParent = newByRef.get(change.parentRef);
    if (
      change.parentRef === change.ref ||
      (!parent && !newParent) ||
      (parent && parent.parentId !== null) ||
      (newParent && newParent.parentRef !== null)
    )
      problems.push(
        '새 하위 작업은 기존 메인 또는 선택한 새 메인에만 연결할 수 있습니다.',
      );
    if (parent?.status === 'DONE')
      problems.push(
        '완료한 메인에 새 하위를 넣어 완료 상태를 변경할 수 없습니다.',
      );
    if (removed.has(change.parentRef))
      problems.push('제외하는 메인에 새 하위 작업을 연결할 수 없습니다.');
  }
  return [...new Set(problems)];
}
