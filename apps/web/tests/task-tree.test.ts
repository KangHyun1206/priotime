import { describe, expect, it } from 'vitest';
import type { PublicTask } from '@priotime/shared';
import {
  visibleTaskGroups,
  childProgress,
} from '../src/features/projects/task-tree.js';

const root: PublicTask = {
  id: 'parent',
  parentId: null,
  title: '개발',
  description: '',
  status: 'IN_PROGRESS',
  weight: 3,
  dueDate: null,
  order: 0,
  source: 'manual',
};
const a: PublicTask = {
  ...root,
  id: 'a',
  parentId: root.id,
  title: '화면 구현',
  weight: 1,
  status: 'DONE',
};
const b: PublicTask = {
  ...a,
  id: 'b',
  title: '서버 구현',
  weight: 3,
  status: 'TODO',
  order: -1,
};
describe('작업 트리의 검색·상태 필터', () => {
  it('서브 작업 검색 시 부모 맥락을 유지한다', () => {
    const groups = visibleTaskGroups([root, a, b], ' 화면 ', 'all');
    expect(groups[0]?.parent).toEqual(root);
    expect(groups[0]?.children).toEqual([a]);
  });
  it('부모 제목 검색은 하위 작업을 함께 표시한다', () => {
    expect(visibleTaskGroups([root, a, b], '개발', 'all')[0]?.children).toEqual(
      [b, a],
    );
  });
  it('완료 필터에서도 원래 부모·전체 자식을 보존한다', () => {
    const group = visibleTaskGroups([root, a, b], '', 'DONE')[0];
    expect(group?.children).toEqual([a]);
    expect(group?.allChildren).toHaveLength(2);
    expect(childProgress(group!.allChildren)).toBe(25);
  });
  it('빈 결과와 작업량 기반 반올림을 처리한다', () => {
    expect(visibleTaskGroups([root, a, b], '없음', 'TODO')).toEqual([]);
    expect(childProgress([])).toBe(0);
    expect(childProgress([a, { ...b, weight: 2 }])).toBe(33);
  });
  it('알림의 대상 작업은 검색·상태 필터에 가려져도 부모와 함께 표시한다', () => {
    const groups = visibleTaskGroups([root, a, b], '없는 제목', 'TODO', a.id);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.parent).toEqual(root);
    expect(groups[0]?.children).toEqual([a]);
  });
});
