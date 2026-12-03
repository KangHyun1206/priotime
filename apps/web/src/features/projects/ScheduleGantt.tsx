import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import {
  ganttDateRange,
  ganttPlacement,
  scheduleDay,
  shiftScheduleDate,
  type ScheduleTask,
} from '@priotime/shared';
import './schedule.css';

const statusNames = { TODO: '할 일', IN_PROGRESS: '진행 중', DONE: '완료' };
type View = { from: string; days: number } | null;
export function ScheduleGantt({
  tasks,
  today,
}: {
  tasks: readonly ScheduleTask[];
  today: string;
}) {
  const [view, setView] = useState<View>(null);
  const [showDone, setShowDone] = useState(true);
  const [limit, setLimit] = useState(40);
  const chartRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, label: 190 });
  const filtered = tasks.filter((task) => showDone || task.status !== 'DONE');
  const scheduled = filtered.filter((task) => task.startDate || task.dueDate);
  const undated = filtered.filter((task) => !task.startDate && !task.dueDate);
  const periodCount = scheduled.filter(
    (task) => task.startDate && task.dueDate,
  ).length;
  const fitted = ganttDateRange(scheduled, today);
  const from = view?.from ?? fitted.from;
  const days = Math.min(
    view?.days ?? fitted.days,
    scheduleDay('9999-12-31') - scheduleDay(from) + 1,
  );
  const dayWidth = view
    ? Math.max(16, (size.width - size.label) / days)
    : Math.max(1, size.width - size.label) / days;
  const timelineWidth = dayWidth * days;
  const last = shiftScheduleDate(from, days - 1);
  const todayOffset = scheduleDay(today) - scheduleDay(from);
  const hasRows = scheduled.length > 0;
  useEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const measure = () => {
      const label =
        element.querySelector('.gantt-label')?.getBoundingClientRect().width ??
        190;
      const width = element.clientWidth;
      setSize((old) =>
        old.width === width && old.label === label ? old : { width, label },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasRows]);
  useEffect(() => {
    if (chartRef.current) chartRef.current.scrollLeft = 0;
  }, [from, days, view]);
  const axisStep =
    [1, 2, 3, 7, 14, 30, 60, 90, 180].find((step) => step * dayWidth >= 44) ??
    366;
  const gridStep = dayWidth >= 8 ? 1 : axisStep;
  const outside = scheduled.filter(
    (task) => !ganttPlacement(task, from, days),
  ).length;
  const href = (task: ScheduleTask) =>
    `/app/projects/${task.projectId}#task-${task.id}`;
  function pan(direction: number) {
    const span = view?.days ?? 28;
    const target = scheduleDay(from) + direction * span;
    const minimum = scheduleDay('0001-01-01');
    const maximum = scheduleDay('9999-12-31') - span + 1;
    const bounded = Math.min(maximum, Math.max(minimum, target));
    setView({
      from: shiftScheduleDate(from, bounded - scheduleDay(from)),
      days: span,
    });
  }
  return (
    <section className="schedule-panel" aria-labelledby="gantt-title">
      <div className="section-heading">
        <h2 id="gantt-title">일정 간트 차트</h2>
        <span>
          기간 {periodCount}개 · 날짜 하나 {scheduled.length - periodCount}개 ·
          미정 {undated.length}개
        </span>
      </div>
      <p className="field-hint">
        가로 막대는 시작일부터 마감일까지의 기간입니다. 기본은 작업 일정 전체를
        화면 너비에 맞춰 보여줍니다. 작업을 누르면 상세 위치로 이동합니다.
      </p>
      <div className="gantt-toolbar">
        <button
          className="button"
          aria-label="이전 일정 기간"
          onClick={() => pan(-1)}
        >
          ← 이전
        </button>
        <button
          className="button"
          onClick={() =>
            setView({ from: shiftScheduleDate(today, -1), days: 14 })
          }
        >
          오늘 기준
        </button>
        <button
          className="button"
          aria-label="다음 일정 기간"
          onClick={() => pan(1)}
        >
          다음 →
        </button>
        <button
          className={`button ${view ? '' : 'primary'}`}
          onClick={() => setView(null)}
        >
          전체 일정 맞춤
        </button>
        <label>
          표시 기간
          <select
            aria-label="간트 표시 기간"
            value={view ? String(view.days) : 'fit'}
            onChange={(event) =>
              setView(
                event.target.value === 'fit'
                  ? null
                  : { from, days: Number(event.target.value) },
              )
            }
          >
            <option value="fit">전체 일정 맞춤</option>
            <option value="7">1주</option>
            <option value="14">2주</option>
            <option value="28">4주</option>
            <option value="56">8주</option>
            <option value="84">12주</option>
          </select>
        </label>
        <label className="schedule-checkbox">
          <input
            type="checkbox"
            checked={showDone}
            onChange={(event) => setShowDone(event.target.checked)}
          />
          완료 작업 포함
        </label>
      </div>
      <p className="field-hint">
        {from} ~ {last} ·{' '}
        {todayOffset >= 0 && todayOffset < days
          ? '주황색 선: 오늘'
          : '오늘은 표시 기간 밖입니다.'}
        {view
          ? ' · 날짜 영역을 가로로 밀어 확인할 수 있습니다.'
          : ' · 전체 일정의 최대 1년을 표시합니다.'}
      </p>
      <div className="gantt-legend" aria-label="일정 상태 범례">
        <span>
          <i className="legend-todo" aria-hidden="true" />할 일
        </span>
        <span>
          <i className="legend-progress" aria-hidden="true" />
          진행 중
        </span>
        <span>
          <i className="legend-done" aria-hidden="true" />
          완료
        </span>
        <span>
          <i className="legend-overdue" aria-hidden="true" />
          지연
        </span>
      </div>
      {scheduled.length > 0 && periodCount === 0 && (
        <p className="form-alert">
          시작일과 마감일이 모두 설정된 작업이 없습니다. 날짜 하나만 있는 작업은
          ◆로 표시합니다. 가로 막대로 보려면 프로젝트에서 시작일·마감일을 모두
          설정해주세요.
        </p>
      )}
      {outside > 0 && (
        <p className="field-hint">
          {outside}개 작업이 선택 기간 밖에 있습니다.{' '}
          <button className="button" onClick={() => setView(null)}>
            일정 있는 기간 보기
          </button>
        </p>
      )}
      {!scheduled.length ? (
        <p className="schedule-empty">
          설정된 작업 일정이 없습니다. 프로젝트에서 하위 작업을 편집하거나 ‘작업
          순서로 일정 배정’을 사용하세요.
        </p>
      ) : (
        <div
          className="gantt-scroll"
          ref={chartRef}
          role="region"
          aria-label="작업 일정 간트 차트"
          tabIndex={0}
        >
          <div
            className="gantt-grid"
            style={{
              gridTemplateColumns: `var(--gantt-label-width, 190px) ${timelineWidth}px`,
            }}
          >
            <div className="gantt-label gantt-corner">프로젝트 · 작업</div>
            <div className="gantt-axis">
              {Array.from(
                { length: Math.ceil(days / axisStep) },
                (_, index) => (
                  <span
                    key={index}
                    style={{
                      left: Math.min(
                        index * axisStep * dayWidth,
                        Math.max(0, timelineWidth - 44),
                      ),
                    }}
                  >
                    {shiftScheduleDate(from, index * axisStep)
                      .slice(5)
                      .replace('-', '/')}
                  </span>
                ),
              )}
            </div>
            {scheduled.slice(0, limit).map((task) => {
              const placement = ganttPlacement(task, from, days);
              const overdue =
                task.status !== 'DONE' &&
                task.dueDate !== null &&
                task.dueDate < today;
              const label = `${task.projectTitle} · ${task.mainTitle ? task.mainTitle + ' · ' : ''}${task.title} · ${task.startDate ?? '시작 미정'} ~ ${task.dueDate ?? '마감 미정'} · ${statusNames[task.status]}${overdue ? ' · 지연' : ''}`;
              const gap = Math.min(4, dayWidth / 3);
              const left = placement
                ? placement.partial
                  ? Math.max(
                      0,
                      Math.min(
                        timelineWidth - 20,
                        (placement.left + 0.5) * dayWidth - 10,
                      ),
                    )
                  : placement.left * dayWidth + gap / 2
                : 0;
              const width = placement
                ? placement.partial
                  ? 20
                  : Math.max(
                      1,
                      Math.min(
                        timelineWidth - left,
                        placement.width * dayWidth - gap,
                      ),
                    )
                : 0;
              return (
                <div className="gantt-row" key={`${task.projectId}:${task.id}`}>
                  <Link className="gantt-label" to={href(task)} title={label}>
                    <small>
                      {task.projectTitle}
                      {task.mainTitle ? ` · ${task.mainTitle}` : ''}
                    </small>
                    <strong>{task.title}</strong>
                    <small>
                      {task.startDate ?? '시작 미정'} ~{' '}
                      {task.dueDate ?? '마감 미정'} · {statusNames[task.status]}
                      {overdue ? ' · 지연' : ''}
                    </small>
                  </Link>
                  <div
                    className="gantt-track"
                    style={
                      {
                        '--gantt-grid-width': `${dayWidth * gridStep}px`,
                      } as CSSProperties
                    }
                  >
                    {todayOffset >= 0 && todayOffset < days && (
                      <span
                        className="gantt-today"
                        style={{ left: (todayOffset + 0.5) * dayWidth }}
                        aria-hidden="true"
                      />
                    )}
                    {placement ? (
                      <Link
                        className={`gantt-bar gantt-${task.status.toLowerCase()} ${overdue ? 'gantt-overdue' : ''} ${placement.partial ? 'gantt-marker' : ''}`}
                        to={href(task)}
                        aria-label={label}
                        title={label}
                        style={{ left, width }}
                      >
                        {placement.partial ? '◆' : <span>{task.title}</span>}
                      </Link>
                    ) : (
                      <button
                        className="gantt-outside button"
                        onClick={() =>
                          setView({
                            from: task.startDate ?? task.dueDate!,
                            days: 14,
                          })
                        }
                      >
                        이 작업 일정 보기
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {scheduled.length > limit && (
        <button
          className="button"
          onClick={() => setLimit((value) => value + 40)}
        >
          일정 더 보기 ({Math.min(limit, scheduled.length)}/{scheduled.length})
        </button>
      )}
      {undated.length > 0 && (
        <details className="gantt-undated">
          <summary>시작일·마감일 모두 미정인 작업 {undated.length}개</summary>
          <ul>
            {undated.map((task) => (
              <li key={`${task.projectId}:${task.id}`}>
                <Link to={href(task)}>
                  {task.projectTitle} · {task.title}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
