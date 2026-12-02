import { coverageCriteria } from '@priotime/shared';
import type { PlanProvider } from '../apps/api/src/modules/ai/planner.js';
import type { TaskProvider } from '../apps/api/src/modules/ai/task-assistant.js';

export const testTaskProvider: TaskProvider = async (input) => {
  if (input.instruction.includes('[실패]')) throw new Error('test-only');
  return JSON.stringify({
    suggestions:
      input.mode === 'generate'
        ? [
            {
              title: '완료 기준과 결과물 정의',
              description: '검토 가능한 결과물 목록과 통과 기준을 작성합니다.',
              weight: 1,
            },
            {
              title: '핵심 흐름 구현 및 확인',
              description:
                '주요 흐름을 구현하고 정한 통과 기준으로 확인합니다.',
              weight: 3,
            },
          ]
        : [],
    review: {
      coverage: coverageCriteria.map((criterion) => ({
        criterion,
        verdict: '보완 필요',
        evidence:
          '로컬 Mock은 요구사항 충족을 확정하지 않습니다. 메인 설명과 결과물 범위를 비교하세요.',
        recommendation: '누락된 시나리오와 완료 기준을 확인하세요.',
      })),
      summary:
        '로컬 데모용 AI Mock 검토입니다. 실제 Gemini 평가가 아닙니다. 범위와 완료 기준을 함께 확인하세요.',
      strengths: ['메인과 하위의 두 단계 구조를 유지하고 있습니다.'],
      issues: [
        {
          taskId: input.children[0]?.id ?? input.main.id,
          message: '완료를 확인할 기준이 더 구체적이면 좋습니다.',
          suggestion: '확인할 화면이나 결과물과 통과 조건을 설명에 추가하세요.',
        },
      ],
      nextSteps: [
        '중복된 범위를 정리하고 실제 요구사항에 맞는지 직접 검토하세요.',
      ],
    },
  });
};

// 명시적인 로컬 데모/E2E 전용. 프로덕션 서버는 이 모듈을 참조하지 않습니다.
export const testProvider: PlanProvider = async (input) => {
  if (input.idea.includes('[실패]'))
    throw Object.assign(new Error('test-only'), { status: 503 });
  if (input.round === 0)
    return JSON.stringify({
      kind: 'follow_up',
      questions: [
        {
          field: 'scope',
          question: '이번 프로젝트에서 어디까지 구현하고 싶나요?',
        },
      ],
    });
  return JSON.stringify({
    kind: 'draft',
    project: {
      title: '개인 프로젝트 관리 서비스',
      description: '작은 작업으로 나누고 진행률을 확인하는 서비스',
      dueDate: null,
    },
    tasks: [
      {
        tempId: 'main',
        parentTempId: null,
        title: '서비스 구현',
        description: '',
        weight: 2,
        dueDate: null,
        order: 0,
      },
      {
        tempId: 'small',
        parentTempId: 'main',
        title: '화면 구현',
        description: '',
        weight: 1,
        dueDate: null,
        order: 0,
      },
      {
        tempId: 'large',
        parentTempId: 'main',
        title: 'API 연결',
        description: '',
        weight: 3,
        dueDate: null,
        order: 1,
      },
    ],
    assumptions: [
      '로컬 데모용 모델(Mock)입니다. 실제 Gemini 응답이 아닙니다.',
      '정확한 일정은 미정입니다.',
    ],
  });
};

export const testReplanProvider: import('../apps/api/src/modules/ai/replanning.js').ReplanProvider =
  async (input) => {
    if (input.instruction.includes('[실패]')) throw new Error('test-only');
    const editable = input.tasks.find(
      (task) => task.status !== 'DONE' && task.title !== '제외할 작업',
    );
    const obsolete = input.tasks.find(
      (task) =>
        task.title === '제외할 작업' &&
        task.status !== 'DONE' &&
        !input.tasks.some(
          (child) => child.parentId === task.id && child.status === 'DONE',
        ),
    );
    return JSON.stringify({
      summary:
        '로컬 데모용 AI Mock 재계획입니다. 기존 프로젝트를 유지하며 새 방향의 작업을 제안합니다. 실제 Gemini 응답이 아닙니다.',
      project: {
        ...input.project,
        title: '방향을 전환한 프로젝트',
        description: input.instruction,
      },
      changes: [
        ...(editable
          ? [
              {
                action: 'update',
                taskId: editable.id,
                title: '변경한 핵심 범위',
                description:
                  '새 방향의 핵심 흐름을 구현하고 동작을 확인합니다.',
                weight: 2,
                dueDate: editable.dueDate,
                reason: '새 방향에 맞게 기존 범위를 조정합니다.',
              },
            ]
          : []),
        {
          action: 'add',
          ref: 'new_direction',
          parentRef: null,
          title: '새 방향 핵심 기능',
          description: '새 목표의 사용자 흐름을 검증합니다.',
          weight: 2,
          dueDate: null,
          reason: '새로 필요한 메인 범위입니다.',
        },
        {
          action: 'add',
          ref: 'new_direction_child',
          parentRef: 'new_direction',
          title: '새 방향 시나리오 확인',
          description: '핵심 시나리오가 끝까지 동작하는지 확인합니다.',
          weight: 1,
          dueDate: null,
          reason: '메인 작업의 완료 기준을 확인합니다.',
        },
        ...(obsolete && input.instruction.includes('제외')
          ? [
              {
                action: 'remove',
                taskId: obsolete.id,
                reason: '새 방향에서 사용하지 않는 범위입니다.',
              },
            ]
          : []),
      ],
      warnings: [
        '완료한 작업은 그대로 유지합니다. 실제 요구사항에 맞는지 검토하세요.',
      ],
    });
  };
