import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  aiPlanRequestSchema,
  dateOnlySchema,
  MAX_AI_TASKS,
  type AiPlanRequest,
  type AiPlanResult,
  type PublicTask,
} from '@priotime/shared';
import { Check, Leaf, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  Modal,
  ProjectForm,
  TaskForm,
  type ProjectFields,
  type TaskFields,
} from '../projects/forms';
import { createProject, projectKey } from '../projects/api';
import { CreationTabs } from './CreationTabs';
import { WaitingPanel } from '../../app/RequestFeedback';
import { requestPlan } from './api';
import {
  approveDraft,
  normalizeDraft,
  removeDraftTask,
  type AiDraft,
  type DraftTask,
} from './draft';
import './ai-planner.css';

const ideaSchema = z.object({
  idea: aiPlanRequestSchema.shape.idea,
  deadline: z.union([dateOnlySchema, z.literal('')]),
});
type IdeaFields = z.infer<typeof ideaSchema>;
type Question = Extract<
  AiPlanResult,
  { kind: 'follow_up' }
>['questions'][number];
type Editor =
  | { kind: 'project' }
  | { kind: 'task'; task?: DraftTask; parentTempId: string | null };

function PlanInput({
  initial,
  busy,
  submit,
  manual,
}: {
  initial: IdeaFields;
  busy: boolean;
  submit: (fields: IdeaFields) => void;
  manual: (fields: IdeaFields) => void;
}) {
  const form = useForm<IdeaFields>({
    resolver: zodResolver(ideaSchema),
    defaultValues: initial,
  });
  return (
    <form
      className="project-form ai-input-form"
      noValidate
      onSubmit={form.handleSubmit(submit)}
    >
      <fieldset disabled={busy}>
        <label htmlFor="ai-idea">어떤 프로젝트를 시작하고 싶나요?</label>
        <textarea
          id="ai-idea"
          rows={6}
          maxLength={3000}
          placeholder="무엇을, 누구를 위해 만들고 싶은지 적어주세요. 목표와 범위가 구체적일수록 도움이 됩니다. 예: 대학생이 개인 과제와 기말 프로젝트의 작업·마감을 관리하는 반응형 웹 서비스를 React로 만들고 싶어요."
          aria-invalid={Boolean(form.formState.errors.idea)}
          aria-describedby="ai-idea-hint ai-idea-error"
          {...form.register('idea')}
        />
        <span id="ai-idea-hint" className="field-hint">
          30~3000자 · 비밀번호나 API 키 등 비밀 정보는 입력하지 마세요.
        </span>
        <span id="ai-idea-error" className="field-error">
          {form.formState.errors.idea &&
            '프로젝트 설명을 30~3000자로 입력해주세요.'}
        </span>
        <label htmlFor="ai-deadline">
          알고 있는 마감일 <span className="optional-label">선택</span>
        </label>
        <input
          id="ai-deadline"
          type="date"
          aria-describedby="ai-deadline-hint ai-deadline-error"
          aria-invalid={Boolean(form.formState.errors.deadline)}
          {...form.register('deadline')}
        />
        <span id="ai-deadline-hint" className="field-hint">
          정해지지 않았다면 비워두세요. AI가 날짜를 임의로 확정하지 않습니다.
        </span>
        <span id="ai-deadline-error" className="field-error">
          {form.formState.errors.deadline?.message}
        </span>
        <div className="ai-start-actions">
          <button className="button primary" type="submit">
            <Sparkles size={16} />
            {busy ? '프로젝트를 생각하고 있어요…' : 'AI와 설계 시작'}
          </button>
          <button
            className="text-button"
            type="button"
            onClick={() => manual(form.getValues())}
          >
            직접 만들기로 전환
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function AiPlannerPage() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const controller = useRef<AbortController | null>(null);
  const [conversation, setConversation] = useState<AiPlanRequest | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [questionRound, setQuestionRound] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<AiDraft | null>(null);
  const [manualIds, setManualIds] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState<DraftTask | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [localError, setLocalError] = useState('');
  const [cancelled, setCancelled] = useState(false);
  useEffect(() => () => controller.current?.abort(), []);
  const planner = useMutation({
    meta: { pendingLabel: 'AI가 목표에 맞는 계획을 정리하고 있어요' },
    mutationFn: (input: AiPlanRequest) => {
      const next = new AbortController();
      controller.current = next;
      return requestPlan(input, next.signal);
    },
    onSuccess: (result, input) => {
      if (controller.current?.signal.aborted) return;
      setConversation(input);
      setLocalError('');
      if (result.kind === 'follow_up') {
        setQuestions(result.questions);
        setQuestionRound(input.round);
        setAnswers({});
      } else {
        setDraft(normalizeDraft(result));
        setQuestions([]);
        setManualIds(new Set());
        setReviewed(false);
      }
    },
    onSettled: () => {
      controller.current = null;
    },
  });
  const saving = useMutation({
    meta: { pendingLabel: '확인한 프로젝트를 저장하고 있어요' },
    mutationFn: createProject,
    onSuccess: async (project) => {
      client.setQueryData(projectKey(project.id), project);
      await client.invalidateQueries({ queryKey: ['projects', 'list'] });
      navigate(`/app/projects/${project.id}`, { replace: true });
    },
  });
  function run(input: AiPlanRequest) {
    setCancelled(false);
    setLocalError('');
    planner.mutate(input);
  }
  function start(fields: IdeaFields) {
    const input = aiPlanRequestSchema.parse({
      idea: fields.idea,
      known: { deadline: fields.deadline || null },
      answers: [],
      round: 0,
    });
    setConversation(input);
    run(input);
  }
  function manual(fields?: IdeaFields) {
    controller.current?.abort();
    const idea = fields?.idea ?? conversation?.idea ?? '';
    const due = fields?.deadline ?? conversation?.known.deadline;
    navigate('/app/projects/new', {
      state: {
        manualPrefill: {
          title: '',
          description: idea.slice(0, 2000),
          dueDate: dateOnlySchema.safeParse(due).success ? due : null,
        },
      },
    });
  }
  function answerQuestions(skip = false) {
    if (!conversation) return;
    const round = skip ? 2 : (Math.min(2, questionRound + 1) as 1 | 2);
    run(
      aiPlanRequestSchema.parse({
        ...conversation,
        round,
        answers: [
          ...conversation.answers,
          ...questions.map((question) => ({
            field: question.field,
            answer: skip ? '' : (answers[question.field] ?? ''),
          })),
        ],
      }),
    );
  }
  function editDraft(next: AiDraft) {
    setDraft(normalizeDraft(next));
    setReviewed(false);
    setLocalError('');
    saving.reset();
  }
  function openTask(task?: DraftTask, parentTempId: string | null = null) {
    if (!task && draft && draft.tasks.length >= MAX_AI_TASKS) {
      setLocalError(
        '초안은 최대 60개 작업까지 구성할 수 있습니다. 기존 작업을 정리한 뒤 추가해주세요.',
      );
      return;
    }
    setEditor({
      kind: 'task',
      task,
      parentTempId: task?.parentTempId ?? parentTempId,
    });
  }
  function saveTask(fields: TaskFields) {
    if (!draft || editor?.kind !== 'task') return;
    const task: DraftTask = {
      title: fields.title,
      description: fields.description,
      weight: fields.weight,
      dueDate: fields.dueDate || null,
      order: fields.order,
      tempId: editor.task?.tempId ?? crypto.randomUUID(),
      parentTempId: editor.parentTempId,
    };
    if (!editor.task)
      setManualIds((current) => new Set([...current, task.tempId]));
    editDraft({
      ...draft,
      tasks: editor.task
        ? draft.tasks.map((current) =>
            current.tempId === task.tempId ? task : current,
          )
        : [...draft.tasks, task],
    });
    setEditor(null);
  }
  function saveProjectFields(fields: ProjectFields) {
    if (draft)
      editDraft({
        ...draft,
        project: { ...fields, dueDate: fields.dueDate || null },
      });
    setEditor(null);
  }
  function approve() {
    if (!draft || !reviewed) return;
    try {
      const payload = approveDraft(draft, manualIds);
      setLocalError('');
      saving.mutate(payload);
    } catch {
      setLocalError(
        '프로젝트 이름·작업 제목·마감일·연결 관계를 확인해주세요. 작업은 1~60개가 필요합니다.',
      );
    }
  }
  const busy = planner.isPending;
  const saveBusy = saving.isPending;
  const editorTask: PublicTask | undefined =
    editor?.kind === 'task' && editor.task
      ? {
          id: editor.task.tempId,
          parentId: editor.task.parentTempId,
          title: editor.task.title,
          description: editor.task.description,
          weight: editor.task.weight,
          dueDate: editor.task.dueDate,
          order: editor.task.order,
          status: 'TODO',
          source: manualIds.has(editor.task.tempId) ? 'manual' : 'ai',
        }
      : undefined;
  const roots =
    draft?.tasks
      .filter((task) => task.parentTempId === null)
      .sort((a, b) => a.order - b.order) ?? [];
  return (
    <>
      <Link className="text-link" to="/app/projects">
        프로젝트 목록
      </Link>
      <div className="project-page-heading ai-page-heading">
        <div>
          <span className="eyebrow">
            <Sparkles size={13} /> A LITTLE HELP TO GET STARTED
          </span>
          <h1>
            {draft ? '생각이 계획이 되는 순간.' : '막막한 시작에,'}
            <br />
            {!draft && <span>작은 실마리를.</span>}
          </h1>
          <p>
            {draft
              ? 'AI가 제안한 초안입니다. 내 방식으로 고친 뒤 확정하세요.'
              : '목표를 이야기해주면, 실행할 수 있는 작업으로 함께 나눠볼게요.'}
          </p>
        </div>
        <span className="ai-brand-mark">
          <Sparkles size={32} strokeWidth={1} />
        </span>
      </div>
      <CreationTabs mode="ai" />
      <ol className="ai-steps" aria-label="AI 설계 단계">
        <li className={!questions.length && !draft ? 'active' : ''}>
          <span>{questions.length || draft ? <Check size={12} /> : '1'}</span>{' '}
          목표 설명
        </li>
        <li className={questions.length ? 'active' : ''}>
          <span>{draft ? <Check size={12} /> : '2'}</span> 필요한 질문
        </li>
        <li className={draft ? 'active' : ''}>
          <span>3</span> 초안 검토
        </li>
      </ol>
      {localError && (
        <div role="alert" className="form-alert">
          {localError}
        </div>
      )}
      {planner.isError && !cancelled && (
        <div role="alert" className="form-alert ai-error">
          <strong>AI 설계를 완료하지 못했어요.</strong>
          <p>
            {planner.error instanceof TypeError
              ? '서버에 연결할 수 없습니다. 입력 내용은 유지되니 다시 시도해주세요.'
              : planner.error.message}
          </p>
          <button type="button" className="button" onClick={() => manual()}>
            직접 만들기로 계속
          </button>
        </div>
      )}
      {cancelled && (
        <p className="form-success" role="status">
          요청 대기를 취소했습니다. 입력 내용은 유지됩니다.
        </p>
      )}
      {busy && (
        <WaitingPanel title="목표에 맞는 다음 단계를 정리하고 있습니다.">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setCancelled(true);
              controller.current?.abort();
            }}
          >
            요청 취소
          </button>
        </WaitingPanel>
      )}
      {!draft && !questions.length && (
        <section className="ai-input-panel">
          <div className="new-project-label">
            <Sparkles size={19} />
            <h2>목표를 들려주세요</h2>
          </div>
          <PlanInput
            initial={{
              idea: conversation?.idea ?? '',
              deadline: conversation?.known.deadline ?? '',
            }}
            busy={busy}
            submit={start}
            manual={manual}
          />
          <p className="ai-privacy-note">
            설명과 답변은 Gemini에 전달됩니다. 초안은 이 화면에서만 검토하며
            확정 전에는 프로젝트로 저장되지 않습니다. 계정별 일일 사용량 제한이
            적용됩니다.
          </p>
        </section>
      )}
      {!draft && questions.length > 0 && (
        <section className="ai-input-panel">
          <span className="ai-question-count">
            추가 질문 {questionRound + 1} / 2
          </span>
          <h2>조금 더 알려주실래요?</h2>
          <p className="form-hint">답하기 어려운 항목은 비워두셔도 괜찮아요.</p>
          <form
            className="project-form"
            onSubmit={(event) => {
              event.preventDefault();
              answerQuestions();
            }}
          >
            <fieldset disabled={busy}>
              {questions.map((question) => (
                <div key={question.field}>
                  <label htmlFor={`ai-answer-${question.field}`}>
                    {question.question}
                  </label>
                  <textarea
                    id={`ai-answer-${question.field}`}
                    rows={2}
                    maxLength={1000}
                    value={answers[question.field] ?? ''}
                    onChange={(event) =>
                      setAnswers((current) => ({
                        ...current,
                        [question.field]: event.target.value,
                      }))
                    }
                  />
                </div>
              ))}
              <div className="ai-start-actions">
                <button type="submit" className="button primary">
                  {questionRound === 1
                    ? '답변하고 초안 만들기'
                    : '답변 전달하기'}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => answerQuestions(true)}
                >
                  건너뛰고 초안 만들기
                </button>
              </div>
            </fieldset>
          </form>
          <button
            type="button"
            className="text-button ai-manual-link"
            disabled={busy}
            onClick={() => manual()}
          >
            직접 만들기로 전환
          </button>
        </section>
      )}
      {draft && (
        <>
          <div className="ai-draft-banner">
            <Sparkles size={19} />
            <div>
              <strong>AI가 만든 초안 · 아직 저장되지 않았어요</strong>
              <p>
                제목·설명·난이도·마감일을 확인하세요. 완료 상태는 모두 ‘할 일’로
                시작합니다.
              </p>
            </div>
          </div>
          <section className="ai-project-summary">
            <div>
              <h2>{draft.project.title}</h2>
              <p>{draft.project.description || '프로젝트 설명이 없습니다.'}</p>
              <span>마감 {draft.project.dueDate ?? '미정'}</span>
            </div>
            <button
              className="button"
              disabled={saveBusy}
              onClick={() => setEditor({ kind: 'project' })}
            >
              <Pencil size={14} /> 프로젝트 정보 수정
            </button>
          </section>
          {draft.assumptions.length > 0 && (
            <section className="ai-assumptions">
              <h2>확인이 필요한 가정</h2>
              <ul>
                {draft.assumptions.map((assumption, index) => (
                  <li key={index}>{assumption}</li>
                ))}
              </ul>
            </section>
          )}
          <div className="section-heading">
            <h2>
              작업 초안{' '}
              <span className="count-label">{draft.tasks.length} / 60</span>
            </h2>
            <button
              className="button primary"
              disabled={saveBusy}
              onClick={() => openTask()}
            >
              <Plus size={15} /> 메인 작업 추가
            </button>
          </div>
          <div className="ai-draft-tree">
            {roots.map((parent) => {
              const children = draft.tasks
                .filter((task) => task.parentTempId === parent.tempId)
                .sort((a, b) => a.order - b.order);
              const row = (task: DraftTask, isRoot: boolean) => (
                <div className="ai-draft-task">
                  <div className="ai-draft-task-copy">
                    <h3>{task.title}</h3>
                    {task.description && <p>{task.description}</p>}
                    <div className="task-meta">
                      <span>
                        난이도 {task.weight}
                        {draft.tasks.some(
                          (child) => child.parentTempId === task.tempId,
                        )
                          ? ' · 하위 최고값 자동'
                          : ''}
                      </span>
                      <span>마감 {task.dueDate ?? '미정'}</span>
                      {manualIds.has(task.tempId) && <span>직접 추가</span>}
                    </div>
                  </div>
                  <div className="ai-draft-actions">
                    <button
                      className="icon-button"
                      disabled={saveBusy}
                      aria-label={`${task.title} 초안 편집`}
                      onClick={() => openTask(task)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      className="icon-button"
                      disabled={saveBusy}
                      aria-label={`${task.title} 초안 삭제`}
                      onClick={() => setDeleting(task)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {isRoot && (
                    <button
                      className="add-child-button"
                      disabled={saveBusy}
                      onClick={() => openTask(undefined, task.tempId)}
                    >
                      <Plus size={13} /> 하위 작업 추가
                    </button>
                  )}
                </div>
              );
              return (
                <article className="task-group" key={parent.tempId}>
                  {row(parent, true)}
                  {children.length > 0 && (
                    <div className="ai-draft-children">
                      {children.map((child) => (
                        <div key={child.tempId}>{row(child, false)}</div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          {roots.length === 0 && (
            <div className="empty-tasks">
              <Leaf size={25} />
              <p>메인 작업을 한 개 이상 추가해주세요.</p>
            </div>
          )}
          <section className="ai-approve-panel">
            {saving.isError && (
              <div className="form-alert" role="alert">
                {saving.error instanceof TypeError
                  ? '저장에 실패했습니다. 수정한 초안은 유지됩니다.'
                  : saving.error.message}
              </div>
            )}
            <label className="ai-review-check">
              <input
                type="checkbox"
                checked={reviewed}
                disabled={saveBusy}
                onChange={(event) => setReviewed(event.target.checked)}
              />
              <span>
                AI 초안과 가정을 검토했고, 이 내용으로 프로젝트를 만들겠습니다.
              </span>
            </label>
            <div className="ai-approve-actions">
              <button
                type="button"
                className="text-button"
                disabled={saveBusy}
                onClick={() => setDiscarding(true)}
              >
                초안 폐기하고 다시 시작
              </button>
              <button
                type="button"
                className="button primary"
                disabled={saveBusy || !reviewed}
                onClick={approve}
              >
                {saveBusy
                  ? '프로젝트를 저장하고 있습니다…'
                  : '검토한 초안으로 프로젝트 만들기'}
              </button>
            </div>
          </section>
        </>
      )}
      {draft && editor && (
        <Modal
          title={
            editor.kind === 'project'
              ? '초안 프로젝트 정보 수정'
              : editor.task
                ? '초안 작업 수정'
                : editor.parentTempId
                  ? '초안 하위 작업 추가'
                  : '초안 메인 작업 추가'
          }
          busy={false}
          onClose={() => setEditor(null)}
        >
          {editor.kind === 'project' ? (
            <ProjectForm
              initial={{
                ...draft.project,
                dueDate: draft.project.dueDate ?? '',
              }}
              busy={false}
              onSubmit={saveProjectFields}
              onCancel={() => setEditor(null)}
              submitLabel="초안에 적용"
            />
          ) : (
            <TaskForm
              initial={editorTask}
              derived={Boolean(
                editor.task &&
                draft.tasks.some(
                  (task) => task.parentTempId === editor.task!.tempId,
                ),
              )}
              showStatus={false}
              busy={false}
              onSubmit={saveTask}
              onCancel={() => setEditor(null)}
              submitLabel="초안에 적용"
              order={draft.tasks
                .filter((task) => task.parentTempId === editor.parentTempId)
                .reduce((max, task) => Math.max(max, task.order + 1), 0)}
            />
          )}
        </Modal>
      )}
      {draft && deleting && (
        <Modal
          title="초안 작업을 삭제할까요?"
          busy={false}
          onClose={() => setDeleting(null)}
        >
          <p className="confirm-copy">
            “{deleting.title}”
            {deleting.parentTempId === null ? '와 하위 작업' : ''}을 초안에서
            삭제합니다. 기존 프로젝트에는 영향을 주지 않습니다.
          </p>
          <div className="form-actions">
            <button className="button" onClick={() => setDeleting(null)}>
              취소
            </button>
            <button
              className="button danger"
              onClick={() => {
                editDraft(removeDraftTask(draft, deleting.tempId));
                setDeleting(null);
              }}
            >
              초안에서 삭제
            </button>
          </div>
        </Modal>
      )}
      {discarding && (
        <Modal
          title="초안을 폐기할까요?"
          busy={false}
          onClose={() => setDiscarding(false)}
        >
          <p className="confirm-copy">
            검토 중인 초안과 수정 내용을 버립니다. 프로젝트는 아직 저장되지
            않았으며 기존 프로젝트에는 영향을 주지 않습니다.
          </p>
          <div className="form-actions">
            <button className="button" onClick={() => setDiscarding(false)}>
              유지하기
            </button>
            <button
              className="button danger"
              onClick={() => {
                setDraft(null);
                setQuestions([]);
                setDiscarding(false);
                setReviewed(false);
                setLocalError('');
                saving.reset();
                planner.reset();
              }}
            >
              폐기하고 다시 시작
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
