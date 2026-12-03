import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  taskAssistantResultSchema,
  projectResponseSchema,
  type ProjectDetail,
  type PublicTask,
  type SubtaskSuggestion,
} from '@priotime/shared';
import { apiRequest } from '../../lib/api-client';
import { HelpTip } from '../../app/HelpTip';
import { Modal } from '../projects/forms';
import { projectKey, getProject } from '../projects/api';
import { SocialError } from '../social/SocialError';
import { WaitingPanel } from '../../app/RequestFeedback';

const responseSchema = z.object({
  data: taskAssistantResultSchema,
  version: z.number().int().nonnegative(),
});
export function TaskAssistant({
  project,
  main,
  onClose,
}: {
  project: ProjectDetail;
  main: PublicTask;
  onClose: () => void;
}) {
  const id = useId();
  const client = useQueryClient();
  const [instruction, setInstruction] = useState('');
  const [draft, setDraft] = useState<SubtaskSuggestion[]>([]);
  const [version, setVersion] = useState(project.version);
  const [reviewed, setReviewed] = useState(false);
  const [reviewSignature, setReviewSignature] = useState('');
  const [mode, setMode] = useState<'generate' | 'review' | 'draft'>('generate');
  const [reviewVersion, setReviewVersion] = useState(project.version);
  const [notice, setNotice] = useState('');
  const unavailable =
    project.status !== 'active' ||
    !project.tasks.some((task) => task.id === main.id);
  const children = project.tasks.filter((t) => t.parentId === main.id);
  const mutation = useMutation({
    meta: { pendingLabel: 'AI가 작업 구조를 정리하고 있어요' },
    mutationFn: async (next: 'generate' | 'review' | 'draft') => {
      const response = await apiRequest(
        `/api/projects/${project.id}/tasks/${main.id}/ai`,
        {
          method: 'POST',
          body: {
            mode: next === 'draft' ? 'review' : next,
            instruction,
            expectedVersion: project.version,
            ...(next === 'draft' ? { proposedDraft: draft } : {}),
          },
        },
      );
      return responseSchema.parse(await response.json());
    },
    onSuccess: (response, next) => {
      if (next === 'generate') setDraft(response.data.suggestions);
      setReviewSignature(
        next === 'generate'
          ? JSON.stringify(response.data.suggestions)
          : next === 'draft'
            ? JSON.stringify(draft)
            : '',
      );
      setReviewVersion(response.version);
      setVersion(response.version);
      setReviewed(false);
    },
  });
  const save = useMutation({
    mutationFn: async () =>
      projectResponseSchema.parse(
        await (
          await apiRequest(
            `/api/projects/${project.id}/tasks/${main.id}/subtasks`,
            {
              method: 'POST',
              body: { expectedVersion: version, tasks: draft },
            },
          )
        ).json(),
      ).data,
    onSuccess: (next) => {
      client.setQueryData(projectKey(project.id), next);
      void client.invalidateQueries({ queryKey: ['projects', 'list'] });
      void client.invalidateQueries({ queryKey: ['team', project.id] });
      onClose();
    },
  });
  const refresh = useMutation({
    mutationFn: () => getProject(project.id),
    onSuccess: (latest) => {
      client.setQueryData(projectKey(project.id), latest);
      setVersion(latest.version);
      setReviewed(false);
      save.reset();
      setNotice(
        '최신 프로젝트를 불러왔습니다. 초안은 유지됩니다. 기존 하위 작업과 비교한 뒤 다시 검토 체크를 해주세요.',
      );
    },
  });
  const busy = mutation.isPending || save.isPending || refresh.isPending;
  const change = (index: number, fields: Partial<SubtaskSuggestion>) => {
    setDraft((current) =>
      current.map((task, at) => (at === index ? { ...task, ...fields } : task)),
    );
    setReviewed(false);
  };
  const run = (next: 'generate' | 'review' | 'draft') => {
    setMode(next);
    setNotice('');
    save.reset();
    mutation.mutate(next);
  };
  const review = mutation.data?.data.review;
  return (
    <Modal
      title={`AI 하위 작업 도우미 · ${main.title}`}
      busy={save.isPending}
      onClose={onClose}
    >
      <p className="form-hint">
        현재 메인과 하위 {children.length}개를 바탕으로 조언합니다. 프로젝트
        설명과 해당 작업 내용은 Gemini에 전달되며, 생성·검토도 일일 AI 요청
        한도를 사용합니다. 결과는 수정 전 참고용입니다.
      </p>
      <div className="field-label">
        <label htmlFor={`${id}-instruction`}>추가 요청</label>
        <HelpTip label="AI 요청 안내">
          예: 한 작업을 하루 안에 끝낼 수 있게 나누기, 결과물과 완료 기준 확인.
          비밀값은 입력하지 마세요. 검토는 작업을 자동 수정하지 않습니다.
        </HelpTip>
      </div>
      <textarea
        id={`${id}-instruction`}
        rows={3}
        maxLength={1500}
        value={instruction}
        disabled={busy}
        onChange={(event) => setInstruction(event.target.value)}
        placeholder="원하는 분해 기준이나 검토할 부분을 적어주세요."
      />
      <div className="form-actions">
        <button
          className="button primary"
          disabled={busy || unavailable}
          onClick={() => run('generate')}
        >
          AI 하위 작업 생성
        </button>
        <button
          className="button"
          disabled={busy || unavailable || !children.length}
          onClick={() => run('review')}
        >
          기존 하위 작업 검토
        </button>
      </div>
      {mutation.isPending && (
        <WaitingPanel title="AI가 작업 구조와 완료 기준을 검토하고 있습니다…" />
      )}
      <SocialError error={mutation.error} />
      {review && !mutation.isPending && (
        <section className="advice-panel" aria-label="AI 검토 어드바이스">
          <h3>
            {mode === 'draft'
              ? '현재 초안과 기존 하위 검토'
              : mode === 'review'
                ? '기존 하위 작업 검토'
                : '생성 초안에 대한 조언'}
          </h3>
          <p>{review.summary}</p>
          <h4>메인 목표 대비 충족도 검토</h4>
          {review.coverage.map((item) => (
            <div className="coverage-item" key={item.criterion}>
              <strong>
                {item.criterion} · {item.verdict}
              </strong>
              <p>{item.evidence}</p>
              {item.recommendation && <p>보완: {item.recommendation}</p>}
            </div>
          ))}
          {review.strengths.length > 0 && (
            <>
              <h4>잘 구성된 점</h4>
              <ul>
                {review.strengths.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            </>
          )}
          {review.issues.length > 0 && (
            <>
              <h4>보완할 부분</h4>
              <ul>
                {review.issues.map((issue, i) => (
                  <li key={i}>
                    <strong>
                      {project.tasks.find((t) => t.id === issue.taskId)
                        ?.title ?? '전체 구성'}
                    </strong>
                    : {issue.message}
                    <p>{issue.suggestion}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
          {review.nextSteps.length > 0 && (
            <>
              <h4>다음 행동</h4>
              <ul>
                {review.nextSteps.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            </>
          )}
          <p className="field-hint">
            AI의 의견은 참고용이며, 요구사항과 실제 완료 기준은 직접 확인하세요.
          </p>
        </section>
      )}
      {!mutation.isPending && draft.length > 0 && (
        <section>
          <h3>새 하위 작업 초안 · 아직 저장되지 않았어요</h3>
          <p className="form-hint">
            기존 작업은 유지하고 아래 작업만 추가합니다. 마감일은 미정으로
            저장합니다. 새 하위가 생기면 메인 상태는 하위 기준으로 다시
            계산됩니다.
          </p>
          {draft.map((task, index) => (
            <fieldset className="subtask-draft" disabled={busy} key={index}>
              <label htmlFor={`${id}-title-${index}`}>
                초안 {index + 1} 이름
              </label>
              <input
                id={`${id}-title-${index}`}
                maxLength={120}
                value={task.title}
                onChange={(event) =>
                  change(index, { title: event.target.value })
                }
              />
              <label htmlFor={`${id}-desc-${index}`}>
                초안 {index + 1} 설명·완료 기준
              </label>
              <textarea
                id={`${id}-desc-${index}`}
                maxLength={2000}
                rows={2}
                value={task.description}
                onChange={(event) =>
                  change(index, { description: event.target.value })
                }
              />
              <label htmlFor={`${id}-weight-${index}`}>
                초안 {index + 1} 난이도
              </label>
              <select
                id={`${id}-weight-${index}`}
                value={task.weight}
                onChange={(event) =>
                  change(index, {
                    weight: Number(event.target.value) as 1 | 2 | 3,
                  })
                }
              >
                <option value={1}>1 · 쉬움</option>
                <option value={2}>2 · 보통</option>
                <option value={3}>3 · 어려움</option>
              </select>
              <button
                className="button"
                onClick={() => {
                  setDraft((current) =>
                    current.filter((_, at) => at !== index),
                  );
                  setReviewed(false);
                }}
              >
                초안 {index + 1} 제외
              </button>
            </fieldset>
          ))}
          {(JSON.stringify(draft) !== reviewSignature ||
            reviewVersion !== project.version) && (
            <p className="form-alert">
              초안을 편집했습니다. 위 AI 의견은 편집 이전 기준입니다. 현재
              초안을 다시 검토할 수 있습니다.
            </p>
          )}
          <button
            className="button"
            disabled={busy || unavailable}
            onClick={() => run('draft')}
          >
            편집한 초안 AI 검토
          </button>
          <label className="ai-review-check">
            <input
              type="checkbox"
              checked={reviewed}
              disabled={busy}
              onChange={(event) => setReviewed(event.target.checked)}
            />
            <span>하위 작업 초안과 조언을 검토했습니다.</span>
          </label>
          <button
            className="button primary"
            disabled={
              busy ||
              unavailable ||
              !reviewed ||
              version !== project.version ||
              draft.some((t) => !t.title.trim())
            }
            onClick={() => save.mutate()}
          >
            검토한 하위 작업 추가
          </button>
        </section>
      )}
      <SocialError error={save.error} />
      {(save.error || version !== project.version) && (
        <div className="form-alert">
          <p>초안은 유지됩니다. 최신 하위 작업과 비교한 뒤 승인하세요.</p>
          <button
            className="button"
            disabled={busy}
            onClick={() => refresh.mutate()}
          >
            최신 프로젝트 확인
          </button>
        </div>
      )}
      <SocialError error={refresh.error} />
      {notice && (
        <div className="form-success" role="status">
          {notice}
          <p>
            현재 하위 작업:{' '}
            {children.map((task) => task.title).join(', ') || '없음'}
          </p>
        </div>
      )}
      {unavailable && (
        <p role="alert">
          메인이 삭제되었거나 프로젝트가 보관되어 추가할 수 없습니다. 초안
          내용을 확인한 뒤 창을 닫아주세요.
        </p>
      )}
    </Modal>
  );
}
