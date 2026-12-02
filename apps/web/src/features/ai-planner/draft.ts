import {
  aiPlanResultSchema,
  createProjectSchema,
  type AiPlanResult,
} from '@priotime/shared';

export type AiDraft = Extract<AiPlanResult, { kind: 'draft' }>;
export type DraftTask = AiDraft['tasks'][number];
export function normalizeDraft(draft: AiDraft): AiDraft {
  return {
    ...draft,
    tasks: draft.tasks.map((task) => {
      const children = draft.tasks.filter(
        (child) => child.parentTempId === task.tempId,
      );
      return children.length
        ? {
            ...task,
            weight: Math.max(...children.map((child) => child.weight)) as
              1 | 2 | 3,
          }
        : task;
    }),
  };
}
export function removeDraftTask(draft: AiDraft, tempId: string): AiDraft {
  return {
    ...draft,
    tasks: draft.tasks.filter(
      (task) => task.tempId !== tempId && task.parentTempId !== tempId,
    ),
  };
}
export function approveDraft(
  draft: AiDraft,
  manualIds: ReadonlySet<string> = new Set(),
) {
  const parsed = aiPlanResultSchema.parse(draft);
  if (parsed.kind !== 'draft') throw new Error('검토할 초안이 없습니다.');
  return createProjectSchema.parse({
    ...parsed.project,
    tasks: parsed.tasks.map((task) => ({
      ...task,
      source: manualIds.has(task.tempId) ? 'manual' : 'ai',
    })),
  });
}
