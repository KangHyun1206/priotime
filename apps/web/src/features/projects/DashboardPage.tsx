import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { dashboardResponseSchema } from '@priotime/shared';
import {
  LayoutDashboard,
  Clock3,
  AlertCircle,
  CheckCheck,
  RefreshCw,
} from 'lucide-react';
import { useCurrentUser } from '../auth/use-auth';
import { socialRead } from '../social/api';
import { SocialError } from '../social/SocialError';
import { HelpTip } from '../../app/HelpTip';
import { PageSkeleton } from '../../app/RequestFeedback';
import '../social/workspace.css';
import { ScheduleGantt } from './ScheduleGantt';

const names = {
  overdue: '지연',
  today: '오늘 마감',
  week: '7일 이내',
  later: '예정',
  undated: '마감 미정',
};
export function DashboardPage() {
  const user = useCurrentUser();
  const [scope, setScope] = useState('mine');
  const [project, setProject] = useState('all');
  const [limit, setLimit] = useState(20);
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) =>
      socialRead('/api/social/dashboard', dashboardResponseSchema, signal),
    refetchInterval: 15000,
  });
  const data = query.data?.data;
  const tasks = (data?.tasks ?? []).filter(
    (task) =>
      (project === 'all' || task.projectId === project) &&
      (scope === 'all' ||
        !task.assigneeId ||
        task.assigneeId === user.data?.id),
  );
  const approvals = (data?.approvals ?? []).filter(
    (item) => project === 'all' || item.projectId === project,
  );
  const stats = [
    {
      label: '지연 작업',
      value: tasks.filter((task) => task.priority === 'overdue').length,
      Icon: AlertCircle,
    },
    {
      label: '오늘 마감',
      value: tasks.filter((task) => task.priority === 'today').length,
      Icon: Clock3,
    },
    {
      label: '7일 이내 마감',
      value: tasks.filter((task) => task.priority === 'week').length,
      Icon: CheckCheck,
    },
    {
      label: 'PM 검토 대기',
      value: approvals.reduce((sum, item) => sum + item.count, 0),
      Icon: LayoutDashboard,
    },
  ];
  return (
    <>
      <div className="project-page-heading">
        <div>
          <div className="eyebrow">MY NEXT PRIORITIES</div>
          <h1>작업 대시보드</h1>
          <p>여러 프로젝트에서 먼저 처리할 일을 한곳에서 확인하세요.</p>
        </div>
        <Link className="button" to="/app/projects">
          프로젝트 목록
        </Link>
      </div>
      <div className="dashboard-toolbar">
        <label>
          <span id="dashboard-scope-label">작업 범위</span>
          <select
            aria-labelledby="dashboard-scope-label"
            value={scope}
            onChange={(event) => {
              setScope(event.target.value);
              setLimit(20);
            }}
          >
            <option value="mine">내 담당 + 미지정</option>
            <option value="all">팀 전체</option>
          </select>
        </label>
        <label>
          <span id="dashboard-project-label">프로젝트</span>
          <select
            aria-labelledby="dashboard-project-label"
            value={project}
            onChange={(event) => {
              setProject(event.target.value);
              setLimit(20);
            }}
          >
            <option value="all">전체 프로젝트</option>
            {data?.projects.map((item) => (
              <option value={item.id} key={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={16} />
          새로고침
        </button>
      </div>
      <SocialError error={query.error} />
      {query.isPending && <PageSkeleton label="우선순위를 모으고 있습니다…" />}
      {data && (
        <>
          <p className="field-hint">
            참여 중인 프로젝트 {data.projects.length}개 · 기준일 {data.today}{' '}
            (한국 시간) · 최근 확인{' '}
            {new Date(data.generatedAt).toLocaleTimeString('ko-KR')} · 15초마다
            갱신
          </p>
          <section className="dashboard-stats" aria-label="우선순위 요약">
            {stats.map(({ label, value, Icon }) => (
              <div key={label}>
                <Icon size={21} />
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </section>
          <ScheduleGantt
            today={data.today}
            tasks={data.schedule.filter(
              (task) =>
                (project === 'all' || task.projectId === project) &&
                (scope === 'all' ||
                  !task.assigneeId ||
                  task.assigneeId === user.data?.id),
            )}
          />
          {approvals.length > 0 && (
            <section className="dashboard-approvals">
              <h2>PM이 먼저 검토할 요청</h2>
              {approvals.map((item) => (
                <Link
                  className="priority-approval"
                  key={item.projectId}
                  to={`/app/projects/${item.projectId}#team-management`}
                >
                  {item.projectTitle}
                  <strong>{item.count}건 검토</strong>
                </Link>
              ))}
            </section>
          )}
          <section>
            <div className="section-heading">
              <h2>
                먼저 처리할 작업{' '}
                <HelpTip label="대시보드 우선순위 안내">
                  지연→오늘→7일 이내→이후 마감→마감 미정 순서입니다. 같은
                  마감일이면 진행 중, 높은 난이도 순입니다. 하위가 있는 메인은
                  중복 표시하지 않습니다. 작업 마감이 없으면 프로젝트 마감을
                  기준으로 표시하고 출처를 구분합니다. 완료·보관·종료 작업은
                  제외합니다.
                </HelpTip>
              </h2>
              <span>{tasks.length}개</span>
            </div>
            {tasks.length === 0 && (
              <div className="social-panel">
                <p>이 범위에 미완료 작업이 없습니다.</p>
                <Link className="text-link" to="/app/projects">
                  프로젝트에서 작업 확인
                </Link>
              </div>
            )}
            <div className="priority-list">
              {tasks.slice(0, limit).map((task) => (
                <Link
                  key={`${task.projectId}:${task.id}`}
                  className="priority-card"
                  to={`/app/projects/${task.projectId}#task-${task.id}`}
                >
                  <span className={`priority-tag priority-${task.priority}`}>
                    {names[task.priority]}
                  </span>
                  <div className="priority-copy">
                    <span className="field-hint">
                      {task.projectTitle}
                      {task.mainTitle && ` · ${task.mainTitle}`}
                    </span>
                    <h3>{task.title}</h3>
                    <p>
                      {task.status === 'IN_PROGRESS' ? '진행 중' : '할 일'} ·
                      난이도 {task.weight} ·{' '}
                      {task.assigneeName ?? '담당자 미지정'}
                    </p>
                  </div>
                  <span className="priority-date">
                    {task.dueDate ?? '마감 미정'}
                    <small>
                      {task.dueSource === 'project'
                        ? '프로젝트 마감 기준'
                        : task.dueSource === 'task'
                          ? '작업 마감 기준'
                          : ''}
                    </small>
                  </span>
                </Link>
              ))}
            </div>
            {tasks.length > limit && (
              <button
                className="button"
                onClick={() => setLimit((value) => value + 20)}
              >
                작업 더 보기 ({Math.min(limit, tasks.length)}/{tasks.length})
              </button>
            )}
          </section>
        </>
      )}
    </>
  );
}
