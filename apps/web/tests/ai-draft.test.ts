import { describe, expect, it } from 'vitest';
import {
  approveDraft,
  removeDraftTask,
  type AiDraft,
} from '../src/features/ai-planner/draft.js';

const draft: AiDraft = {
  kind: 'draft',
  project: { title: '초안', description: '', dueDate: null },
  assumptions: ['일정 미정'],
  tasks: [
    {
      tempId: 'm1',
      parentTempId: null,
      title: '메인',
      description: '',
      weight: 1,
      dueDate: null,
      order: 0,
    },
    {
      tempId: 's1',
      parentTempId: 'm1',
      title: '서브',
      description: '',
      weight: 2,
      dueDate: null,
      order: 0,
    },
    {
      tempId: 'm2',
      parentTempId: null,
      title: '또 다른 메인',
      description: '',
      weight: 1,
      dueDate: null,
      order: 1,
    },
  ],
};
describe('초안 편집과 승인 데이터', () => {
  it('메인 삭제는 하위를 함께 제거하고 원본을 유지한다', () => {
    expect(
      removeDraftTask(draft, 'm1').tasks.map((task) => task.tempId),
    ).toEqual(['m2']);
    expect(draft.tasks).toHaveLength(3);
  });
  it('하위 삭제는 부모를 보존한다', () =>
    expect(
      removeDraftTask(draft, 's1').tasks.map((task) => task.tempId),
    ).toEqual(['m1', 'm2']));
  it('수정한 제목·날짜와 작업의 출처를 승인 payload에 반영한다', () => {
    const payload = approveDraft(
      {
        ...draft,
        project: {
          ...draft.project,
          title: '직접 수정',
          dueDate: '2026-12-01',
        },
      },
      new Set(['m2']),
    );
    expect(payload.title).toBe('직접 수정');
    expect(payload.dueDate).toBe('2026-12-01');
    expect(payload.tasks[0]?.source).toBe('ai');
    expect(payload.tasks[2]?.source).toBe('manual');
    expect(payload.tasks[0]).not.toHaveProperty('status');
    expect(payload.tasks[0]).not.toHaveProperty('id');
    expect(payload).not.toHaveProperty('assumptions');
  });
  it('승인 전에 비어 있는 작업과 연결 오류를 다시 검사한다', () => {
    expect(() => approveDraft({ ...draft, tasks: [] })).toThrow();
    expect(() =>
      approveDraft({ ...draft, tasks: [draft.tasks[1]!] }),
    ).toThrow();
  });
});
