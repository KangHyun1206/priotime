import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  applyReplanSchema,
  projectResponseSchema,
  replanProblems,
  replanResultSchema,
  type ProjectDetail,
  type ReplanChange,
  type ReplanResult,
} from '@priotime/shared';
import { apiRequest } from '../../lib/api-client';
import { Modal } from '../projects/forms';
import { getProject, projectKey } from '../projects/api';
import { SocialError } from '../social/SocialError';
import { HelpTip } from '../../app/HelpTip';
import './replanning.css';
import { PendingLabel, WaitingPanel } from '../../app/RequestFeedback';

const responseSchema = z.object({
  data: replanResultSchema,
  version: z.number().int().nonnegative(),
});
const labels = { add: '추가', update: '수정', remove: '제외' };
export function ProjectReplanner({
  project,
  onClose,
}: {
  project: ProjectDetail;
  onClose: () => void;
}) {
  const id = useId();
  const client = useQueryClient();
  const controller = useRef<AbortController | null>(null);
  const [instruction, setInstruction] = useState('');
  const [generatedInstruction, setGeneratedInstruction] = useState('');
  const [plan, setPlan] = useState<ReplanResult | null>(null);
  const [base, setBase] = useState(project);
  const [version, setVersion] = useState(project.version);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [includeProject, setIncludeProject] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [excludeConfirmed, setExcludeConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => () => controller.current?.abort(), []);
  const generate = useMutation({
    meta: { pendingLabel: 'AI가 프로젝트 변경안을 준비하고 있어요' },
    mutationFn: async () => {
      controller.current?.abort();
      controller.current = new AbortController();
      const before = project;
      const request = instruction.trim();
      const result = responseSchema.parse(
        await (
          await apiRequest(`/api/projects/${project.id}/ai/replan`, {
            method: 'POST',
            body: { instruction: request, expectedVersion: project.version },
            signal: controller.current.signal,
          })
        ).json(),
      );
      return { ...result, before, request };
    },
    onSuccess: (result) => {
      setPlan(result.data);
      setBase(result.before);
      setVersion(result.version);
      setGeneratedInstruction(result.request);
      setSelected(new Set());
      setIncludeProject(false);
      setReviewed(false);
      setExcludeConfirmed(false);
      setNotice('');
    },
  });
  const chosen = plan?.changes.filter((_, index) => selected.has(index)) ?? [];
  const parsed = applyReplanSchema.safeParse({
    expectedVersion: version,
    ...(includeProject && plan ? { project: plan.project } : {}),
    changes: chosen,
  });
  const problems = parsed.success
    ? replanProblems(base.tasks, chosen)
    : ['반영할 항목을 선택하고 입력값을 확인하세요.'];
  const hasRemoval = chosen.some((change) => change.action === 'remove');
  const instructionChanged = Boolean(
    plan && instruction.trim() !== generatedInstruction,
  );
  const save = useMutation({
    mutationFn: async () => {
      if (!parsed.success) throw new Error('선택한 변경 내용을 확인하세요.');
      return projectResponseSchema.parse(
        await (
          await apiRequest(`/api/projects/${project.id}/ai/replan/apply`, {
            method: 'POST',
            body: parsed.data,
          })
        ).json(),
      ).data;
    },
    onSuccess: (next) => {
      client.setQueryData(projectKey(project.id), next);
      void client.invalidateQueries({ queryKey: ['projects', 'list'] });
      onClose();
    },
  });
  const refresh = useMutation({
    mutationFn: () => getProject(project.id),
    onSuccess: (latest) => {
      client.setQueryData(projectKey(project.id), latest);
      setBase(latest);
      setVersion(latest.version);
      setReviewed(false);
      setExcludeConfirmed(false);
      save.reset();
      setNotice(
        '변경안과 방향 설명을 유지했습니다. 아래의 현재 내용과 제안을 다시 비교한 뒤 확인 체크를 해주세요.',
      );
    },
  });
  const busy = generate.isPending || save.isPending || refresh.isPending;
  const unavailable = project.status !== 'active';
  function resetReview() {
    setReviewed(false);
    setExcludeConfirmed(false);
    save.reset();
  }
  function choose(index: number, checked: boolean) {
    if (!plan) return;
    const next = new Set(selected);
    const change = plan.changes[index]!;
    if (checked) {
      next.add(index);
      if (change.action === 'add' && change.parentRef) {
        const parent = plan.changes.findIndex(
          (item) => item.action === 'add' && item.ref === change.parentRef,
        );
        if (parent >= 0) next.add(parent);
      }
    } else {
      next.delete(index);
      if (change.action === 'add')
        plan.changes.forEach((item, at) => {
          if (item.action === 'add' && item.parentRef === change.ref)
            next.delete(at);
        });
    }
    setSelected(next);
    resetReview();
  }
  function edit(
    index: number,
    fields: {
      title?: string;
      description?: string;
      dueDate?: string | null;
      weight?: 1 | 2 | 3;
    },
  ) {
    setPlan((current) =>
      current
        ? {
            ...current,
            changes: current.changes.map((change, at) =>
              at === index && change.action !== 'remove'
                ? { ...change, ...fields }
                : change,
            ),
          }
        : null,
    );
    resetReview();
  }
  function automaticWeight(change: ReplanChange) {
    if (change.action === 'remove') return undefined;
    const target = change.action === 'add' ? change.ref : change.taskId;
    const removed = new Set(
      chosen
        .filter((item) => item.action === 'remove')
        .map((item) => item.taskId),
    );
    const weights = base.tasks
      .filter(
        (task) =>
          task.parentId === target &&
          !removed.has(task.id) &&
          !removed.has(task.parentId!),
      )
      .map((task) => {
        const update = chosen.find(
          (item) => item.action === 'update' && item.taskId === task.id,
        );
        return update?.action === 'update' ? update.weight : task.weight;
      });
    weights.push(
      ...chosen
        .filter((item) => item.action === 'add' && item.parentRef === target)
        .map((item) => (item.action === 'add' ? item.weight : 1)),
    );
    return weights.length ? Math.max(...weights) : undefined;
  }
  function parentTitle(change: ReplanChange) {
    if (change.action !== 'add' || change.parentRef === null)
      return '새 메인 작업';
    const proposed = plan?.changes.find(
      (item) => item.action === 'add' && item.ref === change.parentRef,
    );
    return `${base.tasks.find((task) => task.id === change.parentRef)?.title ?? (proposed?.action === 'add' ? proposed.title : '연결할 메인')} 아래에 추가`;
  }
  return (
    <Modal
      title="기존 프로젝트 AI 재계획"
      busy={save.isPending}
      onClose={onClose}
    >
      <div className="replanner">
        <p className="form-hint">
          이 프로젝트의 방향을 바꾸거나 작업을 추가할 수 있습니다. 새 프로젝트를
          만들지 않으며, 선택한 변경을 승인할 때만 현재 프로젝트에 반영합니다.
          프로젝트 설명과 현재 작업 전체가 Gemini에 전달되고 기존 AI 요청 한도를
          사용합니다.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setReviewed(false);
            save.reset();
            generate.mutate();
          }}
        >
          <div className="field-label">
            <label htmlFor={`${id}-direction`}>어떻게 바꾸고 싶나요?</label>
            <HelpTip label="프로젝트 재계획 안내">
              변경할 목표·유지할 범위·추가할 기능·제외할 기능을 구체적으로
              적어주세요. 완료 작업은 보호하고 추가·수정·제외 제안을 비교합니다.
              비밀값은 입력하지 마세요.
            </HelpTip>
          </div>
          <textarea
            id={`${id}-direction`}
            minLength={2}
            maxLength={3000}
            required
            rows={5}
            value={instruction}
            disabled={busy}
            onChange={(event) => {
              setInstruction(event.target.value);
              setReviewed(false);
            }}
            placeholder="예: 쇼핑몰에서 중고거래 서비스로 바꾸고 싶어요. 로그인은 유지하고 결제는 제외해주세요. 상품 등록과 거래 요청을 메인/하위 작업으로 추가해주세요."
          />
          <button
            className="button primary"
            type="submit"
            disabled={busy || unavailable}
          >
            <PendingLabel
              pending={generate.isPending}
              pendingText="현재 프로젝트를 바탕으로 재계획 중…"
            >
              기존 프로젝트 변경안 제안받기
            </PendingLabel>
          </button>
        </form>
        {generate.isPending && (
          <WaitingPanel
            title="AI가 변경안을 정리하고 있어요"
            detail="현재 작업과 요청하신 방향을 비교하고 있어요. 결과가 준비되면 아래에 표시합니다."
          />
        )}
        <SocialError error={generate.error} />
        {(save.error ||
          version !== project.version ||
          (generate.error && !plan)) && (
          <div className="form-alert">
            <p>
              기존 데이터와 작성한 변경안은 유지됩니다. 최신 프로젝트를 확인한
              뒤 다시 검토하세요.
            </p>
            <button
              className="button"
              disabled={busy}
              onClick={() => refresh.mutate()}
            >
              최신 프로젝트 다시 확인
            </button>
          </div>
        )}
        <SocialError error={refresh.error} />
        {notice && (
          <p role="status" className="form-success">
            {notice}
          </p>
        )}
        {plan && !generate.isPending && (
          <>
            <section className="advice-panel">
              <h3>방향 변경 요약</h3>
              <p>{plan.summary}</p>
              {plan.warnings.length > 0 && (
                <ul>
                  {plan.warnings.map((warning, at) => (
                    <li key={at}>{warning}</li>
                  ))}
                </ul>
              )}
              <p className="field-hint">
                완료 작업과 완료한 하위가 있는 메인은 AI로 제외할 수 없습니다.
                기존 ID·완료 상태·참여자를 보존하며, 새 작업을 추가하면 전체
                진행률은 달라질 수 있습니다.
              </p>
            </section>
            {instructionChanged && (
              <p className="form-alert" role="alert">
                현재 변경안은 이전 설명을 기준으로 합니다. 바꾼 설명으로 다시
                제안받아주세요.
              </p>
            )}
            <section className="replan-change">
              <label className="replan-choice">
                <input
                  type="checkbox"
                  checked={includeProject}
                  disabled={busy}
                  onChange={(event) => {
                    setIncludeProject(event.target.checked);
                    resetReview();
                  }}
                />
                <strong>프로젝트 정보 수정 반영</strong>
              </label>
              <div className="replan-before">
                <strong>현재 정보</strong>
                <p>{base.title}</p>
                <p>{base.description || '설명 없음'}</p>
                <p>마감 {base.dueDate ?? '미정'}</p>
              </div>
              <label htmlFor={`${id}-project-title`}>
                제안한 프로젝트 이름
              </label>
              <input
                id={`${id}-project-title`}
                value={plan.project.title}
                disabled={busy}
                maxLength={100}
                onChange={(event) => {
                  setPlan({
                    ...plan,
                    project: { ...plan.project, title: event.target.value },
                  });
                  resetReview();
                }}
              />
              <label htmlFor={`${id}-project-description`}>
                제안한 프로젝트 설명
              </label>
              <textarea
                id={`${id}-project-description`}
                value={plan.project.description}
                disabled={busy}
                maxLength={2000}
                rows={3}
                onChange={(event) => {
                  setPlan({
                    ...plan,
                    project: {
                      ...plan.project,
                      description: event.target.value,
                    },
                  });
                  resetReview();
                }}
              />
              <label htmlFor={`${id}-project-due`}>제안한 프로젝트 마감</label>
              <input
                id={`${id}-project-due`}
                type="date"
                value={plan.project.dueDate ?? ''}
                disabled={busy}
                onChange={(event) => {
                  setPlan({
                    ...plan,
                    project: {
                      ...plan.project,
                      dueDate: event.target.value || null,
                    },
                  });
                  resetReview();
                }}
              />
            </section>
            <div className="section-heading">
              <h3>작업 변경안 {plan.changes.length}개</h3>
              <button
                className="button"
                disabled={busy}
                onClick={() => {
                  setSelected(
                    new Set(
                      plan.changes.flatMap((change, index) =>
                        change.action === 'remove' ? [] : [index],
                      ),
                    ),
                  );
                  resetReview();
                }}
              >
                추가·수정 선택
              </button>
              <button
                className="button"
                disabled={busy}
                onClick={() => {
                  setSelected(new Set());
                  resetReview();
                }}
              >
                작업 선택 해제
              </button>
            </div>
            {!plan.changes.length && (
              <p>
                작업 변경 제안이 없습니다. 설명을 보완하거나 프로젝트 정보
                변경만 선택할 수 있습니다.
              </p>
            )}
            {plan.changes.map((change, index) => {
              const before =
                change.action === 'add'
                  ? undefined
                  : base.tasks.find((task) => task.id === change.taskId);
              const descendants =
                change.action === 'remove'
                  ? base.tasks.filter((task) => task.parentId === change.taskId)
                  : [];
              return (
                <section
                  className={`replan-change replan-${change.action}`}
                  key={index}
                >
                  <label className="replan-choice">
                    <input
                      type="checkbox"
                      checked={selected.has(index)}
                      disabled={busy}
                      onChange={(event) => choose(index, event.target.checked)}
                    />
                    <strong>
                      {index + 1}. {labels[change.action]} ·{' '}
                      {change.action === 'add'
                        ? change.title
                        : (before?.title ?? '현재 없는 작업')}
                    </strong>
                  </label>
                  <p>{change.reason}</p>
                  {before && (
                    <div className="replan-before">
                      <strong>현재 작업</strong>
                      <p>
                        {before.title} ·{' '}
                        {before.status === 'DONE'
                          ? '완료'
                          : before.status === 'IN_PROGRESS'
                            ? '진행 중'
                            : '할 일'}{' '}
                        · 난이도 {before.weight} · 마감{' '}
                        {before.dueDate ?? '미정'}
                      </p>
                      <p>{before.description || '설명 없음'}</p>
                    </div>
                  )}
                  {change.action === 'add' && (
                    <p className="field-hint">
                      {parentTitle(change)} · 할 일로 생성
                    </p>
                  )}
                  {change.action === 'remove' ? (
                    <p className="form-alert">
                      목록과 진행률에서 제외하며 DB 삭제 기록은 유지합니다.
                      {descendants.length > 0 &&
                        ` 함께 제외되는 하위 ${descendants.length}개: ${descendants.map((task) => task.title).join(', ')}`}
                    </p>
                  ) : (
                    <>
                      <label htmlFor={`${id}-title-${index}`}>
                        제안 {index + 1} 제목
                      </label>
                      <input
                        id={`${id}-title-${index}`}
                        value={change.title}
                        maxLength={120}
                        disabled={busy}
                        onChange={(event) =>
                          edit(index, { title: event.target.value })
                        }
                      />
                      <label htmlFor={`${id}-desc-${index}`}>
                        제안 {index + 1} 설명·완료 기준
                      </label>
                      <textarea
                        id={`${id}-desc-${index}`}
                        value={change.description}
                        rows={3}
                        maxLength={2000}
                        disabled={busy}
                        onChange={(event) =>
                          edit(index, { description: event.target.value })
                        }
                      />
                      <div className="form-two-columns">
                        <div>
                          <label htmlFor={`${id}-weight-${index}`}>
                            제안 {index + 1} 난이도
                          </label>
                          <select
                            id={`${id}-weight-${index}`}
                            value={automaticWeight(change) ?? change.weight}
                            disabled={
                              busy || automaticWeight(change) !== undefined
                            }
                            onChange={(event) =>
                              edit(index, {
                                weight: Number(event.target.value) as 1 | 2 | 3,
                              })
                            }
                          >
                            <option value={1}>1 · 쉬움</option>
                            <option value={2}>2 · 보통</option>
                            <option value={3}>3 · 어려움</option>
                          </select>
                          {automaticWeight(change) !== undefined && (
                            <p className="field-hint">
                              선택한 하위의 최고 난이도로 자동 계산합니다.
                            </p>
                          )}
                        </div>
                        <div>
                          <label htmlFor={`${id}-due-${index}`}>
                            제안 {index + 1} 마감
                          </label>
                          <input
                            id={`${id}-due-${index}`}
                            type="date"
                            value={change.dueDate ?? ''}
                            disabled={busy}
                            onChange={(event) =>
                              edit(index, {
                                dueDate: event.target.value || null,
                              })
                            }
                          />
                        </div>
                      </div>
                    </>
                  )}
                </section>
              );
            })}
            {selected.size > 0 && problems.length > 0 && (
              <ul className="form-alert" role="alert">
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
            {hasRemoval && (
              <label className="ai-review-check">
                <input
                  type="checkbox"
                  checked={excludeConfirmed}
                  disabled={busy}
                  onChange={(event) =>
                    setExcludeConfirmed(event.target.checked)
                  }
                />
                <span>
                  제외할 작업과 함께 제외되는 하위 목록을 확인했습니다.
                </span>
              </label>
            )}
            <label className="ai-review-check">
              <input
                type="checkbox"
                checked={reviewed}
                disabled={busy}
                onChange={(event) => setReviewed(event.target.checked)}
              />
              <span>
                선택한 변경 전후를 검토했고 현재 프로젝트에 반영하겠습니다.
              </span>
            </label>
            <p>
              선택한 작업 {selected.size}개 · 프로젝트 정보{' '}
              {includeProject ? '수정' : '유지'}. 선택하지 않은 작업은
              유지됩니다.
            </p>
            <button
              className="button primary"
              disabled={
                busy ||
                unavailable ||
                instructionChanged ||
                !reviewed ||
                problems.length > 0 ||
                (hasRemoval && !excludeConfirmed) ||
                version !== project.version
              }
              onClick={() => save.mutate()}
            >
              {save.isPending
                ? '같은 프로젝트에 반영 중…'
                : '선택한 변경을 이 프로젝트에 반영'}
            </button>
            <SocialError error={save.error} />
          </>
        )}
        {unavailable && (
          <p role="alert">보관된 프로젝트입니다. 복구 후 다시 확인하세요.</p>
        )}
      </div>
    </Modal>
  );
}
