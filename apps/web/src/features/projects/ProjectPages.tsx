import { lazy, Suspense, useState, useEffect } from 'react';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock3,
  FolderOpen,
  Leaf,
  Pencil,
  Plus,
  Search,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  getToday,
  dateOnlySchema,
  taskStatusSchema,
  type ProjectDetail,
  type PublicTask,
  type TaskStatus,
  suggestedTaskStart,
} from '@priotime/shared';
import { ApiClientError } from '../../lib/api-client';
import { useCurrentUser } from '../auth/use-auth';
import {
  createProject,
  createTask,
  deleteTask,
  getProject,
  listProjects,
  projectKey,
  updateProject,
  updateTask,
} from './api';
import {
  Modal,
  ProjectForm,
  TaskForm,
  type ProjectFields,
  type TaskFields,
} from './forms';
import {
  childProgress,
  visibleTaskGroups,
  type StatusFilter,
} from './task-tree';
import './projects.css';
import { HelpTip } from '../../app/HelpTip';
import { ProjectCollaboration } from '../social/ProjectCollaboration';
import { useCollaboration } from '../social/use-collaboration';
import { TeamPanel } from '../social/TeamPanel';
import { TaskOwnership } from '../social/TaskOwnership';
import { ProjectNote } from '../social/ProjectNote';
import { CreationTabs } from '../ai-planner/CreationTabs';
import { SchedulePlanner } from './SchedulePlanner';

const TaskAssistant = lazy(() =>
  import('../ai-planner/TaskAssistant').then((module) => ({
    default: module.TaskAssistant,
  })),
);

const ProjectReplanner = lazy(() =>
  import('../ai-planner/ProjectReplanner').then((module) => ({
    default: module.ProjectReplanner,
  })),
);
const AiPlannerPage = lazy(() =>
  import('../ai-planner/AiPlannerPage').then((module) => ({
    default: module.AiPlannerPage,
  })),
);
const manualPrefillSchema = z.object({
  manualPrefill: z.object({
    title: z.string().max(100),
    description: z.string().max(2000),
    dueDate: dateOnlySchema.nullable(),
  }),
});

const statusNames = { TODO: '할 일', IN_PROGRESS: '진행 중', DONE: '완료' };
function Failure({ error, retry }: { error: Error; retry?: () => void }) {
  const location = useLocation();
  if (error instanceof ApiClientError && error.status === 401)
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return (
    <section className="empty-projects">
      <h2>불러오지 못했습니다.</h2>
      <p role="alert">
        {error instanceof TypeError
          ? '서버 연결을 확인해주세요.'
          : error.message}
      </p>
      {retry && (
        <button className="button" onClick={retry}>
          다시 시도
        </button>
      )}
      <Link className="text-link" to="/app/projects">
        프로젝트 목록
      </Link>
    </section>
  );
}
function MutationMessage({
  error,
  reload,
  notice,
  latest,
}: {
  error: Error | null;
  reload?: () => void;
  notice?: string;
  latest?: string;
}) {
  return (
    <>
      {error && (
        <div className="form-alert" role="alert">
          {error instanceof TypeError
            ? '서버 연결에 실패했습니다. 작성 내용은 유지되니 다시 시도해주세요.'
            : error.message}
          {error instanceof ApiClientError &&
            error.code === 'VERSION_CONFLICT' &&
            reload && (
              <>
                <p>
                  작성한 내용은 유지됩니다. 최신 내용을 확인한 뒤 다시
                  저장하세요.
                </p>
                <button className="button" type="button" onClick={reload}>
                  최신 데이터 불러오기
                </button>
              </>
            )}
        </div>
      )}
      {notice && (
        <div className="form-success" role="status">
          {notice}
          {latest && <p>서버 최신 정보: {latest}</p>}
        </div>
      )}
    </>
  );
}
function ProgressBar({ value }: { value: number }) {
  return (
    <div
      className="project-progress"
      role="progressbar"
      aria-label="프로젝트 진행률"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span style={{ width: `${value}%` }} />
    </div>
  );
}

export function ProjectsPage() {
  const [status, setStatus] = useState<'active' | 'archived' | 'completed'>(
    'active',
  );
  const user = useCurrentUser();
  const query = useQuery({
    queryKey: ['projects', 'list', status],
    queryFn: ({ signal }) => listProjects(status, signal),
    staleTime: 0,
  });
  return (
    <>
      <div className="eyebrow">
        <span className="small-line" /> MY PROJECTS
      </div>
      <div className="project-page-heading">
        <div>
          <h1>
            나의 프로젝트<span className="heading-dot">.</span>
          </h1>
          <p>{user.data?.displayName}님, 오늘도 한 걸음씩 나아가볼까요?</p>
        </div>
        <Link className="button" to="/app/dashboard">
          전체 작업 대시보드
        </Link>
        <Link className="button primary" to="/app/projects/new">
          <Plus size={17} /> 새 프로젝트
        </Link>
      </div>
      <div className="project-tabs" aria-label="프로젝트 분류">
        <button
          className={status === 'active' ? 'selected' : ''}
          aria-pressed={status === 'active'}
          onClick={() => setStatus('active')}
        >
          <FolderOpen size={16} /> 진행 중
        </button>
        <button
          className={status === 'archived' ? 'selected' : ''}
          aria-pressed={status === 'archived'}
          onClick={() => setStatus('archived')}
        >
          <Archive size={16} /> 보관함
        </button>
        <button
          className={status === 'completed' ? 'selected' : ''}
          aria-pressed={status === 'completed'}
          onClick={() => setStatus('completed')}
        >
          종료됨
        </button>
        <span>{query.data?.length ?? 0}개의 프로젝트</span>
      </div>
      {query.isPending ? (
        <p className="status-message" role="status">
          프로젝트를 불러오고 있습니다…
        </p>
      ) : query.isError ? (
        <Failure
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
      ) : query.data.length === 0 ? (
        <section className="empty-projects">
          <span className="empty-icon">
            <Leaf size={32} />
          </span>
          <h2>
            {status === 'active'
              ? '첫 프로젝트를 시작해보세요.'
              : status === 'completed'
                ? '종료된 프로젝트가 없습니다.'
                : '보관된 프로젝트가 없습니다.'}
          </h2>
          <p>
            {status === 'active'
              ? '작은 목표 하나면 충분해요. 할 일을 나누면서 차근차근 시작하세요.'
              : status === 'completed'
                ? 'PM이 종료한 프로젝트와 동료 평가를 이곳에서 확인할 수 있어요.'
                : '프로젝트를 보관하면 이곳에서 다시 확인하고 복구할 수 있어요.'}
          </p>
          {status === 'active' && (
            <Link className="button primary" to="/app/projects/new">
              <Plus size={16} /> 프로젝트 만들기
            </Link>
          )}
        </section>
      ) : (
        <div className="project-card-grid">
          {query.data.map((project) => (
            <div key={project.id} className="project-card-wrap">
              <Link
                className="project-card"
                key={project.id}
                to={`/app/projects/${project.id}`}
              >
                <div className="project-card-top">
                  <span className="project-folder">
                    <FolderOpen size={22} />
                  </span>
                  <span
                    className={`badge ${project.status === 'archived' ? 'neutral' : project.stats.progress === 100 ? 'success' : 'pending'}`}
                  >
                    {project.status === 'completed'
                      ? '종료됨'
                      : project.status === 'archived'
                        ? '보관됨'
                        : project.stats.progress === 100
                          ? '완료'
                          : '진행 중'}
                  </span>
                </div>
                <h2>{project.title}</h2>
                <p>{project.description || '아직 설명을 적지 않았어요.'}</p>
                <div className="progress-caption">
                  <span>전체 진행률</span>
                  <strong>{project.stats.progress}%</strong>
                </div>
                <ProgressBar value={project.stats.progress} />
                <div className="project-card-bottom">
                  <span>
                    <CheckCheck size={14} />
                    {project.stats.done}/
                    {project.stats.todo +
                      project.stats.inProgress +
                      project.stats.done}{' '}
                    완료
                  </span>
                  <span>
                    {project.dueDate ? `마감 ${project.dueDate}` : '마감 미정'}
                  </span>
                </div>
              </Link>
              <ProjectNote projectId={project.id} title={project.title} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function NewProjectPage() {
  const [params] = useSearchParams();
  return params.get('mode') === 'ai' ? (
    <Suspense
      fallback={
        <p className="status-message" role="status">
          AI 설계를 준비하고 있습니다…
        </p>
      }
    >
      <AiPlannerPage />
    </Suspense>
  ) : (
    <DirectProjectPage />
  );
}

function DirectProjectPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const prefill = manualPrefillSchema.safeParse(location.state);
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: createProject,
    onSuccess: async (project) => {
      client.setQueryData(projectKey(project.id), project);
      await client.invalidateQueries({ queryKey: ['projects', 'list'] });
      navigate(`/app/projects/${project.id}`, { replace: true });
    },
  });
  return (
    <>
      <Link className="text-link" to="/app/projects">
        프로젝트 목록
      </Link>
      <div className="project-page-heading">
        <div>
          <span className="eyebrow">A FRESH START</span>
          <h1>
            새로운 시작을
            <br />
            <span>한곳에.</span>
          </h1>
          <p>목표를 적고, 직접 작업을 구성해보세요.</p>
        </div>
        <Leaf size={45} strokeWidth={1} />
      </div>
      <CreationTabs mode="manual" />
      <section className="new-project-panel">
        <div className="new-project-label">
          <Pencil size={18} />
          <h2>직접 시작하기</h2>
        </div>
        <p className="form-hint">
          필요한 만큼 자유롭게 작업을 추가할 수 있습니다. AI 없이도 모든 작업을
          관리할 수 있어요.
        </p>
        <MutationMessage error={mutation.error} />
        <ProjectForm
          initial={
            prefill.success
              ? {
                  ...prefill.data.manualPrefill,
                  dueDate: prefill.data.manualPrefill.dueDate ?? '',
                }
              : undefined
          }
          busy={mutation.isPending}
          onSubmit={(fields) =>
            mutation.mutate({
              ...fields,
              dueDate: fields.dueDate || null,
              tasks: [],
            })
          }
          onCancel={() => navigate('/app/projects')}
        />
      </section>
    </>
  );
}

type Editor =
  | { kind: 'project'; initial: ProjectDetail; version: number }
  | {
      kind: 'task';
      initial?: PublicTask;
      parentId: string | null;
      version: number;
      derived: boolean;
      order: number;
    };
type Confirmation = {
  kind: 'archive' | 'restore' | 'delete';
  version: number;
  task?: PublicTask;
};

function TaskRow({
  project,
  task,
  highlighted,
  children,
  archived,
  busy,
  onEdit,
  onDelete,
  onStatus,
  onAddChild,
  onAssistant,
  collapsed,
  onToggle,
}: {
  project: ProjectDetail;
  task: PublicTask;
  highlighted?: boolean;
  children?: PublicTask[];
  archived: boolean;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onStatus: (status: TaskStatus) => void;
  onAddChild?: () => void;
  onAssistant?: () => void;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const derived = Boolean(children?.length);
  const overdue =
    task.dueDate !== null &&
    task.dueDate < getToday() &&
    task.status !== 'DONE';
  return (
    <div
      id={`task-${task.id}`}
      className={`task-row ${task.status === 'DONE' ? 'task-done' : ''} ${highlighted ? 'task-highlighted' : ''}`}
    >
      <div className="task-row-main">
        {derived && (
          <button
            type="button"
            className="icon-button task-toggle"
            aria-expanded={!collapsed}
            aria-label={`${task.title} 하위 작업 ${collapsed ? '펼치기' : '접기'}`}
            onClick={onToggle}
          >
            {collapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}
          </button>
        )}
        <div className="task-copy">
          <h3>{task.title}</h3>
          {task.description && <p>{task.description}</p>}
          <div className="task-meta">
            <span>
              난이도 {task.weight}
              {derived ? ' · 하위 최고값 자동' : ''}
            </span>
            {task.startDate && <span>시작 {task.startDate}</span>}
            {task.dueDate && (
              <span className={overdue ? 'overdue-text' : ''}>
                <Clock3 size={12} />
                마감 {task.dueDate}
                {overdue ? ' · 지연' : ''}
              </span>
            )}
            {derived && (
              <span>
                하위{' '}
                {children!.filter((child) => child.status === 'DONE').length}/
                {children!.length} · {childProgress(children!)}%
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="task-row-controls">
        {derived ? (
          <span
            className={`badge ${task.status === 'DONE' ? 'success' : 'neutral'}`}
          >
            {statusNames[task.status]} · 자동
          </span>
        ) : (
          <select
            aria-label={`${task.title} 상태`}
            value={task.status}
            disabled={archived || busy}
            onChange={(event) =>
              onStatus(taskStatusSchema.parse(event.target.value))
            }
          >
            <option value="TODO">할 일</option>
            <option value="IN_PROGRESS">진행 중</option>
            <option value="DONE">완료</option>
          </select>
        )}
        {!archived && (
          <>
            <button
              className="icon-button"
              aria-label={`${task.title} 편집`}
              title="작업 이름·설명·난이도·시작일·마감일 수정"
              disabled={busy}
              onClick={onEdit}
            >
              <Pencil size={15} />
            </button>
            <button
              className="icon-button delete-task"
              aria-label={`${task.title} 삭제`}
              title="확인 후 삭제합니다. 메인은 하위 작업도 함께 삭제됩니다."
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 size={15} />
            </button>
          </>
        )}
      </div>
      <TaskOwnership project={project} task={task} />
      {onAssistant && !archived && (
        <button
          className="add-child-button"
          disabled={busy}
          onClick={onAssistant}
          title="AI로 하위 작업을 제안받거나 기존 구조를 검토합니다. 승인 전에는 저장하지 않습니다."
        >
          AI 하위 작업·검토
        </button>
      )}
      {onAddChild && !archived && (
        <button
          className="add-child-button"
          disabled={busy}
          onClick={onAddChild}
        >
          <Plus size={13} /> 하위 작업
        </button>
      )}
    </div>
  );
}

export function ProjectDetailPage() {
  const location = useLocation();
  const { projectId = '' } = useParams();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: projectKey(projectId),
    queryFn: ({ signal }) => getProject(projectId, signal),
    staleTime: 0,
    refetchInterval: 10000,
  });
  const targetAvailable = location.hash.startsWith('#task-')
    ? Boolean(
        query.data?.tasks.some((task) => `#task-${task.id}` === location.hash),
      )
    : Boolean(query.data?.id);
  useEffect(() => {
    if (targetAvailable && location.hash)
      document
        .getElementById(location.hash.slice(1))
        ?.scrollIntoView({ block: 'center' });
  }, [targetAvailable, location.hash, location.key]);
  const collaboration = useCollaboration(projectId);
  const [replanning, setReplanning] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [assistant, setAssistant] = useState<PublicTask | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const mutation = useMutation({
    mutationFn: (action: () => Promise<ProjectDetail>) => action(),
    onSuccess: (project) => {
      client.setQueryData(projectKey(projectId), project);
      void client.invalidateQueries({ queryKey: ['projects', 'list'] });
      void client.invalidateQueries({ queryKey: ['dashboard'] });
      setEditor(null);
      setConfirmation(null);
      setNotice('');
      setAnnouncement(
        (project.pendingApprovalCount ?? 0) > 0
          ? '변경을 처리했습니다. PM 검토 대기 요청은 수락 전까지 작업에 반영되지 않습니다.'
          : '변경사항이 저장되었습니다.',
      );
      void client.invalidateQueries({ queryKey: ['team', projectId] });
      void client.invalidateQueries({ queryKey: ['inbox'] });
    },
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'VERSION_CONFLICT')
        void query.refetch();
    },
  });
  if (query.isPending)
    return (
      <p className="status-message" role="status">
        프로젝트를 불러오고 있습니다…
      </p>
    );
  if (!query.data)
    return (
      <Failure
        error={query.error ?? new Error('프로젝트를 불러오지 못했습니다.')}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  const project = query.data;
  const archived = project.status !== 'active';
  const isOwner = collaboration.data?.data.role === 'owner';
  const busy = mutation.isPending;
  const groups = visibleTaskGroups(project.tasks, search, filter);
  function openEditor(next: Editor) {
    mutation.reset();
    setNotice('');
    setEditor(next);
    setAnnouncement('');
  }
  function openConfirmation(next: Confirmation) {
    mutation.reset();
    setNotice('');
    setConfirmation(next);
    setAnnouncement('');
  }
  async function refreshVersion() {
    const result = await query.refetch();
    if (result.data && !result.isError) {
      const version = result.data.version;
      setEditor((current) => (current ? { ...current, version } : null));
      setConfirmation((current) => (current ? { ...current, version } : null));
      mutation.reset();
      setNotice(
        '최신 버전을 불러왔습니다. 작성 내용은 유지됩니다. 최신 정보와 비교한 뒤 다시 저장해주세요.',
      );
    }
  }
  function saveProjectFields(fields: ProjectFields) {
    if (editor?.kind === 'project')
      mutation.mutate(() =>
        updateProject(projectId, {
          ...fields,
          dueDate: fields.dueDate || null,
          expectedVersion: editor.version,
        }),
      );
  }
  function saveTaskFields(fields: TaskFields) {
    if (editor?.kind !== 'task') return;
    const { status, ...rest } = fields;
    const input = {
      ...rest,
      startDate: fields.startDate || null,
      dueDate: fields.dueDate || null,
      expectedVersion: editor.version,
    };
    mutation.mutate(() =>
      editor.initial
        ? updateTask(projectId, editor.initial.id, {
            ...input,
            ...(!editor.derived ? { status } : {}),
          })
        : createTask(projectId, { ...input, parentId: editor.parentId }),
    );
  }
  function editTask(task: PublicTask) {
    openEditor({
      kind: 'task',
      initial: task,
      parentId: task.parentId,
      version: project.version,
      derived: project.tasks.some((child) => child.parentId === task.id),
      order: task.order,
    });
  }
  function addTask(parentId: string | null) {
    const siblings = project.tasks.filter((task) => task.parentId === parentId);
    openEditor({
      kind: 'task',
      parentId,
      version: project.version,
      derived: false,
      order: siblings.length
        ? Math.max(...siblings.map((task) => task.order)) + 1
        : 0,
    });
  }
  const latestTask =
    editor?.kind === 'task'
      ? project.tasks.find((task) => task.id === editor.initial?.id)
      : undefined;
  const latest = latestTask
    ? `${latestTask.title} · 설명: ${latestTask.description || '없음'} · ${statusNames[latestTask.status]} · 난이도 ${latestTask.weight} · 순서 ${latestTask.order} · 마감 ${latestTask.dueDate ?? '미정'}`
    : `${project.title} · 설명: ${project.description || '없음'} · 마감 ${project.dueDate ?? '미정'} · ${archived ? '보관됨' : '진행 중'}`;
  return (
    <>
      <Link className="text-link" to="/app/projects">
        프로젝트 목록
      </Link>
      {query.isError && (
        <div className="form-alert" role="alert">
          최신 정보를 불러오지 못했습니다. 기존 화면과 작성 내용은 유지됩니다.
          <button
            type="button"
            className="button"
            onClick={() => {
              void query.refetch();
            }}
          >
            다시 확인
          </button>
        </div>
      )}
      <div className="project-page-heading detail-heading">
        <div>
          <div className="eyebrow">
            {project.status === 'completed'
              ? 'COMPLETED PROJECT'
              : archived
                ? 'ARCHIVED PROJECT'
                : 'YOUR NEXT SMALL STEP'}
          </div>
          <h1>{project.title}</h1>
          {project.description && (
            <p className="project-description">{project.description}</p>
          )}
          <span className="project-deadline">
            <Clock3 size={14} />
            {project.dueDate ? `마감 ${project.dueDate}` : '마감일 미정'}
          </span>
        </div>
        <div className="project-heading-actions">
          {isOwner && !archived && (
            <button
              className="button"
              disabled={busy}
              onClick={() => setScheduling(true)}
            >
              작업 순서로 일정 배정
            </button>
          )}
          {!archived && (
            <button
              className="button primary"
              disabled={busy}
              onClick={() => setReplanning(true)}
              title="현재 프로젝트의 방향과 전체 작업을 AI로 재계획하고 변경 전후를 검토합니다."
            >
              AI로 프로젝트 수정
            </button>
          )}
          {!archived && (
            <button
              className="button"
              disabled={busy}
              onClick={() =>
                openEditor({
                  kind: 'project',
                  initial: project,
                  version: project.version,
                })
              }
            >
              <Pencil size={15} /> 편집
            </button>
          )}
          {isOwner &&
            project.status !== 'completed' &&
            (archived ? (
              <button
                className="button primary"
                disabled={busy}
                onClick={() =>
                  openConfirmation({
                    kind: 'restore',
                    version: project.version,
                  })
                }
              >
                <Undo2 size={16} /> 복구하기
              </button>
            ) : (
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  openConfirmation({
                    kind: 'archive',
                    version: project.version,
                  })
                }
              >
                <Archive size={15} /> 보관
              </button>
            ))}
        </div>
      </div>
      {archived && (
        <div className="archive-banner">
          <Archive size={18} />
          {project.status === 'completed'
            ? '종료된 프로젝트입니다. 아래에서 동료 평가를 진행하세요.'
            : '보관된 프로젝트입니다. 복구하면 다시 작업을 관리할 수 있습니다.'}
          {project.status === 'completed' && (
            <Link className="text-link" to="#peer-reviews">
              동료 평가하러 가기
            </Link>
          )}
        </div>
      )}
      <section className="project-stats" aria-label="프로젝트 진행 상황">
        <div className="overall-stat">
          <div className="progress-caption">
            <span>
              전체 진행률{' '}
              <HelpTip label="진행률 계산 안내">
                완료한 리프 작업의 난이도 합을 전체 리프 난이도 합으로 나눕니다.
                하위 작업이 있는 메인은 중복 계산하지 않으며 진행 중은 완료로
                계산하지 않습니다.
              </HelpTip>
            </span>
            <strong>
              {project.stats.progress}
              <small>%</small>
            </strong>
          </div>
          <ProgressBar value={project.stats.progress} />
          <p>완료한 리프 작업의 난이도를 반영합니다.</p>
        </div>
        <div>
          <CheckCheck size={20} />
          <span>완료</span>
          <strong>{project.stats.done}</strong>
        </div>
        <div>
          <Clock3 size={20} />
          <span>진행 중</span>
          <strong>{project.stats.inProgress}</strong>
        </div>
        <div className={project.stats.overdue ? 'stat-overdue' : ''}>
          <Clock3 size={20} />
          <span>지연</span>
          <strong>{project.stats.overdue}</strong>
        </div>
      </section>
      <p className="save-announcement" role="status" aria-live="polite">
        {busy ? '변경사항을 저장하고 있습니다…' : announcement}
      </p>
      {!editor && !confirmation && (
        <MutationMessage
          error={mutation.error}
          reload={() => {
            void refreshVersion();
          }}
          notice={notice}
          latest={latest}
        />
      )}
      <div className="detail-grid">
        <section className="task-panel">
          <div className="section-heading">
            <h2>
              작업 목록{' '}
              <span className="count-label">{project.tasks.length}</span>
            </h2>
            {!archived && (
              <button
                className="button primary"
                disabled={busy}
                onClick={() => addTask(null)}
              >
                <Plus size={16} /> 메인 작업 추가
              </button>
            )}
          </div>
          <div className="task-filters">
            <label className="task-search">
              <Search size={16} />
              <input
                aria-label="작업 검색"
                placeholder="작업 이름 검색"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <select
              aria-label="작업 상태 필터"
              value={filter}
              onChange={(event) =>
                setFilter(event.target.value as StatusFilter)
              }
            >
              <option value="all">전체 상태</option>
              <option value="TODO">할 일</option>
              <option value="IN_PROGRESS">진행 중</option>
              <option value="DONE">완료</option>
            </select>
          </div>
          {groups.length === 0 ? (
            <div className="empty-tasks">
              <Leaf size={28} />
              <h3>
                {project.tasks.length
                  ? '조건에 맞는 작업이 없습니다.'
                  : '작은 작업부터 시작해보세요.'}
              </h3>
              <p>
                {project.tasks.length
                  ? '검색어나 상태 필터를 바꿔보세요.'
                  : '메인 작업을 추가하고 필요하면 하위 작업으로 나누세요.'}
              </p>
            </div>
          ) : (
            <div className="task-tree">
              {groups.map(({ parent, children, allChildren }) => {
                const folded =
                  collapsed.has(parent.id) &&
                  !allChildren.some(
                    (child) => location.hash === `#task-${child.id}`,
                  ) &&
                  !search.trim() &&
                  filter === 'all';
                const row = (task: PublicTask) => ({
                  project,
                  task,
                  highlighted: location.hash === `#task-${task.id}`,
                  archived,
                  busy,
                  onEdit: () => editTask(task),
                  onDelete: () =>
                    openConfirmation({
                      kind: 'delete',
                      task,
                      version: project.version,
                    }),
                  onStatus: (status: TaskStatus) =>
                    mutation.mutate(() =>
                      updateTask(projectId, task.id, {
                        status,
                        expectedVersion: project.version,
                      }),
                    ),
                });
                return (
                  <article className="task-group" key={parent.id}>
                    <TaskRow
                      {...row(parent)}
                      children={allChildren}
                      onAddChild={() => addTask(parent.id)}
                      onAssistant={() => setAssistant(parent)}
                      collapsed={folded}
                      onToggle={() =>
                        setCollapsed((current) => {
                          const next = new Set(current);
                          if (next.has(parent.id)) next.delete(parent.id);
                          else next.add(parent.id);
                          return next;
                        })
                      }
                    />
                    {!folded && children.length > 0 && (
                      <div className="subtask-list">
                        {children.map((child) => (
                          <TaskRow key={child.id} {...row(child)} />
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
        <aside className="upcoming-panel">
          <span className="upcoming-icon">
            <Leaf size={21} />
          </span>
          <h2>다가오는 마감</h2>
          <p>오늘 이후의 미완료 작업</p>
          {project.stats.upcoming.length ? (
            <ul>
              {project.stats.upcoming.map((task) => (
                <li key={task.id}>
                  <span>{task.title}</span>
                  <time dateTime={task.dueDate ?? undefined}>
                    {task.dueDate}
                  </time>
                </li>
              ))}
            </ul>
          ) : (
            <div className="upcoming-empty">
              다가오는 마감이 없어요.
              <br />
              나의 속도로 차근차근.
            </div>
          )}
          <div className="task-summary">
            <span>할 일</span>
            <strong>{project.stats.todo}개</strong>
          </div>
        </aside>
      </div>
      <ProjectCollaboration projectId={projectId} archived={archived} />
      {scheduling && (
        <SchedulePlanner
          project={project}
          onClose={() => setScheduling(false)}
          onSaved={() => {
            setScheduling(false);
            setAnnouncement(
              '하위 작업 일정을 저장했습니다. 대시보드 간트 차트에서 확인하세요.',
            );
          }}
        />
      )}
      <TeamPanel project={project} />
      {replanning && (
        <Suspense
          fallback={<p role="status">AI 재계획을 준비하고 있습니다…</p>}
        >
          <ProjectReplanner
            project={project}
            onClose={() => setReplanning(false)}
          />
        </Suspense>
      )}
      {assistant && (
        <Suspense
          fallback={<p role="status">AI 도우미를 준비하고 있습니다…</p>}
        >
          <TaskAssistant
            project={project}
            main={assistant}
            onClose={() => setAssistant(null)}
          />
        </Suspense>
      )}
      {editor && (
        <Modal
          title={
            editor.kind === 'project'
              ? '프로젝트 편집'
              : editor.initial
                ? '작업 편집'
                : editor.parentId
                  ? '하위 작업 추가'
                  : '메인 작업 추가'
          }
          busy={busy}
          onClose={() => setEditor(null)}
        >
          <MutationMessage
            error={mutation.error}
            reload={() => {
              void refreshVersion();
            }}
            notice={notice}
            latest={latest}
          />
          {editor.kind === 'project' ? (
            <ProjectForm
              initial={{
                title: editor.initial.title,
                description: editor.initial.description,
                dueDate: editor.initial.dueDate ?? '',
              }}
              busy={busy}
              onSubmit={saveProjectFields}
              onCancel={() => setEditor(null)}
            />
          ) : (
            <TaskForm
              initial={editor.initial}
              suggestedStart={
                !editor.initial && editor.parentId
                  ? suggestedTaskStart(
                      project.tasks,
                      editor.parentId,
                      editor.order,
                      getToday(),
                    )
                  : undefined
              }
              derived={editor.derived}
              order={editor.order}
              busy={busy}
              onSubmit={saveTaskFields}
              onCancel={() => setEditor(null)}
            />
          )}
        </Modal>
      )}
      {confirmation && (
        <Modal
          title={
            confirmation.kind === 'delete'
              ? '작업을 삭제할까요?'
              : confirmation.kind === 'archive'
                ? '프로젝트를 보관할까요?'
                : '프로젝트를 복구할까요?'
          }
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          <p className="confirm-copy">
            {confirmation.kind === 'delete'
              ? `“${confirmation.task?.title}”${confirmation.task?.parentId === null ? '와 그 하위 작업' : ''}을 목록에서 제거합니다. 삭제 기록은 보존되며 진행률 집계에서 제외됩니다.`
              : confirmation.kind === 'archive'
                ? '기존 작업은 유지되며 보관함에서 확인할 수 있습니다. 복구하면 다시 편집할 수 있습니다.'
                : '진행 중 목록으로 돌아가며 작업을 다시 편집할 수 있습니다.'}
          </p>
          <MutationMessage
            error={mutation.error}
            reload={() => {
              void refreshVersion();
            }}
            notice={notice}
            latest={latest}
          />
          <div className="form-actions">
            <button
              className="button"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              취소
            </button>
            <button
              className={`button ${confirmation.kind === 'delete' ? 'danger' : 'primary'}`}
              disabled={busy}
              onClick={() =>
                mutation.mutate(() =>
                  confirmation.kind === 'delete'
                    ? deleteTask(
                        projectId,
                        confirmation.task!.id,
                        confirmation.version,
                      )
                    : updateProject(projectId, {
                        status:
                          confirmation.kind === 'archive'
                            ? 'archived'
                            : 'active',
                        expectedVersion: confirmation.version,
                      }),
                )
              }
            >
              {busy
                ? '저장 중…'
                : confirmation.kind === 'delete'
                  ? '삭제하기'
                  : confirmation.kind === 'archive'
                    ? '보관하기'
                    : '복구하기'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
