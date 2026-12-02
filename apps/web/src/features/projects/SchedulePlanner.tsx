import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getToday,
  planTaskSchedule,
  scheduleInputSchema,
  type ProjectDetail,
  type ScheduleInput,
} from '@priotime/shared';
import { Modal } from './forms';
import { getProject, projectKey, saveTaskSchedule } from './api';
import { SocialError } from '../social/SocialError';
import { ApiClientError } from '../../lib/api-client';
import './schedule.css';

type Preview = {
  input: ScheduleInput;
  plan: ReturnType<typeof planTaskSchedule>;
  version: number;
};
export function SchedulePlanner({
  project,
  onClose,
  onSaved,
}: {
  project: ProjectDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  const [snapshot, setSnapshot] = useState(project);
  const [start, setStart] = useState(getToday());
  const [days, setDays] = useState(1);
  const [keep, setKeep] = useState(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      if (!preview) throw new Error('일정을 먼저 미리 확인하세요.');
      return saveTaskSchedule(project.id, {
        ...preview.input,
        expectedVersion: preview.version,
      });
    },
    onSuccess: async (updated) => {
      client.setQueryData(projectKey(project.id), updated);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['dashboard'] }),
        client.invalidateQueries({ queryKey: ['projects', 'list'] }),
        client.invalidateQueries({ queryKey: ['team', project.id] }),
      ]);
      onSaved();
    },
  });
  function reset() {
    setPreview(null);
    setError(null);
    mutation.reset();
  }
  async function reload() {
    try {
      const latest = await getProject(project.id);
      setSnapshot(latest);
      client.setQueryData(projectKey(project.id), latest);
      reset();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause
          : new Error('최신 프로젝트를 확인하지 못했습니다.'),
      );
    }
  }
  return (
    <Modal
      title="작업 순서로 일정 배정"
      busy={mutation.isPending}
      onClose={onClose}
    >
      <p className="field-hint">
        메인 순서 → 하위 순서대로 배정합니다. 소요일은 달력일 기준이며 난이도와
        별개입니다. 완료 작업은 바꾸지 않습니다. 순서를 바꾼 뒤에도 다시
        미리보기로 확인하고 적용하세요.
      </p>
      <form
        className="project-form"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            const parsed = scheduleInputSchema.safeParse({
              startDate: start,
              daysPerTask: days,
              keepExisting: keep,
            });
            if (!parsed.success)
              throw new Error(
                '유효한 배정 시작일과 1~365일의 소요일을 입력하세요.',
              );
            const input = parsed.data;
            setPreview({
              input,
              plan: planTaskSchedule(snapshot.tasks, input, snapshot.dueDate),
              version: snapshot.version,
            });
            setError(null);
            mutation.reset();
          } catch (cause) {
            setPreview(null);
            setError(
              new Error(
                cause instanceof Error
                  ? cause.message
                  : '일정 입력값을 확인하세요.',
              ),
            );
          }
        }}
      >
        <fieldset disabled={mutation.isPending}>
          <label htmlFor="schedule-base">배정 시작일</label>
          <input
            id="schedule-base"
            type="date"
            required
            value={start}
            onChange={(event) => {
              setStart(event.target.value);
              reset();
            }}
          />
          <label htmlFor="schedule-days">하위 작업당 소요일 (달력일)</label>
          <input
            id="schedule-days"
            type="number"
            min={1}
            max={365}
            required
            value={days}
            onChange={(event) => {
              setDays(event.target.valueAsNumber);
              reset();
            }}
          />
          <label className="schedule-checkbox">
            <input
              type="checkbox"
              checked={keep}
              onChange={(event) => {
                setKeep(event.target.checked);
                reset();
              }}
            />
            기존 시작일·마감일 유지
          </label>
          {!keep && (
            <p className="form-alert">
              기존 미완료 하위 작업의 날짜도 새 일정으로 바뀝니다. 적용 전 아래
              변경 내용을 확인하세요.
            </p>
          )}
          <button className="button" type="submit">
            일정 미리보기
          </button>
        </fieldset>
      </form>
      <SocialError error={error ?? mutation.error} />
      {mutation.error instanceof ApiClientError &&
        mutation.error.code === 'VERSION_CONFLICT' && (
          <button className="button" onClick={() => void reload()}>
            최신 프로젝트 확인
          </button>
        )}
      {preview && (
        <section className="schedule-preview" aria-label="일정 변경 미리보기">
          <h3>
            하위 작업 {preview.plan.items.length}개 · 변경{' '}
            {preview.plan.items.filter((item) => item.changed).length}개
          </h3>
          <p className="field-hint">
            완료 작업 {preview.plan.skippedCompleted}개는 유지됩니다.
            미리보기만으로는 저장되지 않습니다.
          </p>
          {preview.plan.warnings.length > 0 && (
            <div className="form-alert" role="status">
              <strong>일정 확인 필요</strong>
              <ul>
                {preview.plan.warnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            </div>
          )}
          {!preview.plan.items.length && (
            <p>배정할 미완료 하위 작업이 없습니다.</p>
          )}
          <ol className="schedule-preview-list">
            {preview.plan.items.map((item) => (
              <li key={item.id}>
                <strong>
                  {item.mainTitle} · {item.title}
                </strong>
                <span>
                  {item.oldStart ?? '시작 미정'} ~ {item.oldDue ?? '마감 미정'}{' '}
                  → {item.startDate} ~ {item.dueDate}
                  {!item.changed ? ' · 유지' : ''}
                </span>
              </li>
            ))}
          </ol>
          <button
            className="button primary"
            disabled={
              mutation.isPending ||
              !preview.plan.items.some((item) => item.changed)
            }
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? '일정 저장 중…' : '확인한 일정 적용'}
          </button>
        </section>
      )}
    </Modal>
  );
}
