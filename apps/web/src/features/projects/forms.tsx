import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  createProjectSchema,
  difficultyGuide,
  dateOnlySchema,
  taskStatusSchema,
  weightSchema,
  type PublicTask,
} from '@priotime/shared';
import { X } from 'lucide-react';
import { HelpTip } from '../../app/HelpTip';
import { PendingLabel, WaitingPanel } from '../../app/RequestFeedback';

const formDate = z.union([dateOnlySchema, z.literal('')]);
const projectFormSchema = z.object({
  title: createProjectSchema.shape.title,
  description: z.string().max(2000, '설명은 2000자 이내로 입력하세요.'),
  dueDate: formDate,
});
export type ProjectFields = z.infer<typeof projectFormSchema>;
const taskFormSchema = z
  .object({
    title: z.string().trim().min(1, '작업 이름을 입력하세요.').max(120),
    description: z.string().max(2000),
    dueDate: formDate,
    startDate: formDate,
    weight: weightSchema,
    order: z.number().int('정수를 입력하세요.'),
    status: taskStatusSchema,
  })
  .refine(
    (value) =>
      !value.startDate || !value.dueDate || value.startDate <= value.dueDate,
    { path: ['startDate'], message: '시작일은 마감일보다 늦을 수 없습니다.' },
  );
export type TaskFields = z.infer<typeof taskFormSchema>;

export function Modal({
  title,
  children,
  busy,
  onClose,
}: {
  title: string;
  children: ReactNode;
  busy: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLInputElement>('input')?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="project-dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id={id}>{title}</h2>
        <button
          className="icon-button"
          type="button"
          aria-label="닫기"
          disabled={busy}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      {children}
      {busy && <WaitingPanel compact title="처리 결과를 기다리고 있어요" />}
    </dialog>
  );
}
export function ProjectForm({
  initial,
  busy,
  onSubmit,
  onCancel,
  submitLabel = '프로젝트 저장',
}: {
  initial?: ProjectFields;
  busy: boolean;
  onSubmit: (fields: ProjectFields) => void;
  onCancel: () => void;
  submitLabel?: string;
}) {
  const id = useId();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ProjectFields>({
    resolver: zodResolver(projectFormSchema),
    defaultValues: initial ?? { title: '', description: '', dueDate: '' },
  });
  return (
    <form className="project-form" noValidate onSubmit={handleSubmit(onSubmit)}>
      <fieldset disabled={busy}>
        <label htmlFor={`${id}-title`}>프로젝트 이름</label>
        <input
          id={`${id}-title`}
          autoFocus
          maxLength={100}
          placeholder="어떤 목표를 이루고 싶나요?"
          aria-invalid={Boolean(errors.title)}
          aria-describedby={`${id}-title-error`}
          {...register('title')}
        />
        <span className="field-error" id={`${id}-title-error`}>
          {errors.title?.message}
        </span>
        <label htmlFor={`${id}-description`}>
          설명 <span className="optional-label">선택</span>
        </label>
        <textarea
          id={`${id}-description`}
          rows={3}
          maxLength={2000}
          placeholder="목표와 만들고 싶은 결과물을 적어보세요."
          aria-invalid={Boolean(errors.description)}
          aria-describedby={`${id}-description-error`}
          {...register('description')}
        />
        <span className="field-error" id={`${id}-description-error`}>
          {errors.description?.message}
        </span>
        <div className="field-label">
          <label htmlFor={`${id}-due`}>
            마감일 <span className="optional-label">선택</span>
          </label>
          <HelpTip label="마감일 안내">
            날짜만 저장합니다. 미정이면 비워두세요. 오늘 이전의 미완료 리프
            작업은 지연으로 표시하며, 프로젝트 마감이 작업에 자동 복사되지는
            않습니다.
          </HelpTip>
        </div>
        <input
          id={`${id}-due`}
          type="date"
          aria-invalid={Boolean(errors.dueDate)}
          aria-describedby={`${id}-due-error`}
          {...register('dueDate')}
        />
        <span className="field-error" id={`${id}-due-error`}>
          {errors.dueDate?.message}
        </span>
        <div className="form-actions">
          <button className="button" type="button" onClick={onCancel}>
            취소
          </button>
          <button className="button primary" type="submit">
            <PendingLabel pending={busy} pendingText="저장 중…">
              {submitLabel}
            </PendingLabel>
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function TaskForm({
  initial,
  derived,
  busy,
  onSubmit,
  onCancel,
  order = 0,
  showStatus = true,
  submitLabel = '작업 저장',
  suggestedStart,
}: {
  initial?: PublicTask;
  derived: boolean;
  busy: boolean;
  onSubmit: (fields: TaskFields) => void;
  onCancel: () => void;
  order?: number;
  showStatus?: boolean;
  submitLabel?: string;
  suggestedStart?: string;
}) {
  const id = useId();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<TaskFields>({
    resolver: zodResolver(taskFormSchema),
    defaultValues: initial
      ? {
          title: initial.title,
          description: initial.description,
          weight: initial.weight,
          dueDate: initial.dueDate ?? '',
          startDate: initial.startDate ?? '',
          order: initial.order,
          status: initial.status,
        }
      : {
          title: '',
          description: '',
          weight: 1,
          startDate: suggestedStart ?? '',
          dueDate: suggestedStart ?? '',
          order,
          status: 'TODO',
        },
  });
  return (
    <form className="project-form" noValidate onSubmit={handleSubmit(onSubmit)}>
      <fieldset disabled={busy}>
        <label htmlFor={`${id}-title`}>작업 이름</label>
        <input
          id={`${id}-title`}
          autoFocus
          maxLength={120}
          placeholder="실행할 수 있는 작은 일로 적어보세요."
          aria-invalid={Boolean(errors.title)}
          aria-describedby={`${id}-title-error`}
          {...register('title')}
        />
        <span id={`${id}-title-error`} className="field-error">
          {errors.title?.message}
        </span>
        <label htmlFor={`${id}-description`}>
          작업 설명 <span className="optional-label">선택</span>
        </label>
        <textarea
          id={`${id}-description`}
          aria-invalid={Boolean(errors.description)}
          aria-describedby={`${id}-description-error`}
          maxLength={2000}
          rows={3}
          {...register('description')}
        />
        <span id={`${id}-description-error`} className="field-error">
          {errors.description?.message}
        </span>
        <div className="form-two-columns">
          <div>
            <div className="field-label">
              <label htmlFor={`${id}-weight`}>난이도</label>
              <HelpTip label="난이도 안내">
                {`${difficultyGuide} 리프 난이도 1과 3 중 1만 완료하면 진행률은 25%입니다.`}
              </HelpTip>
            </div>
            {derived ? (
              <>
                <output id={`${id}-weight`}>
                  {initial?.weight} · 하위 최고값 자동
                </output>
                <input
                  type="hidden"
                  {...register('weight', { valueAsNumber: true })}
                />
              </>
            ) : (
              <select
                id={`${id}-weight`}
                aria-invalid={Boolean(errors.weight)}
                aria-describedby={`${id}-weight-error`}
                {...register('weight', { valueAsNumber: true })}
              >
                <option value={1}>1 · 쉬움</option>
                <option value={2}>2 · 보통</option>
                <option value={3}>3 · 어려움</option>
              </select>
            )}
            <span id={`${id}-weight-error`} className="field-error">
              {errors.weight?.message}
            </span>
          </div>
          <div>
            <div className="field-label">
              <label htmlFor={`${id}-order`}>정렬 순서</label>
              <HelpTip label="정렬 순서 안내">
                같은 단계에서는 작은 숫자가 먼저 표시됩니다. 난이도나 진행률에는
                영향을 주지 않습니다.
              </HelpTip>
            </div>
            <input
              id={`${id}-order`}
              aria-invalid={Boolean(errors.order)}
              aria-describedby={`${id}-order-error`}
              type="number"
              step={1}
              {...register('order', { valueAsNumber: true })}
            />
            <span id={`${id}-order-error`} className="field-error">
              {errors.order?.message}
            </span>
          </div>
        </div>
        {!initial && suggestedStart && (
          <p className="field-hint">
            앞 작업의 마감 다음날(미정이면 오늘)을 기준으로 1일 일정을
            추천했습니다. 날짜는 직접 바꿀 수 있습니다.
          </p>
        )}
        <label htmlFor={`${id}-start`}>
          시작일 <span className="optional-label">선택</span>
        </label>
        <input
          id={`${id}-start`}
          type="date"
          aria-invalid={Boolean(errors.startDate)}
          aria-describedby={`${id}-start-error`}
          {...register('startDate')}
        />
        <span className="field-error" id={`${id}-start-error`}>
          {errors.startDate?.message}
        </span>
        <div className="field-label">
          <label htmlFor={`${id}-due`}>
            마감일 <span className="optional-label">선택</span>
          </label>
          <HelpTip label="마감일 안내">
            날짜만 저장합니다. 미정이면 비워두세요. 오늘 이전의 미완료 리프
            작업은 지연으로 표시하며, 프로젝트 마감이 작업에 자동 복사되지는
            않습니다.
          </HelpTip>
        </div>
        <input
          id={`${id}-due`}
          aria-invalid={Boolean(errors.dueDate)}
          aria-describedby={`${id}-due-error`}
          type="date"
          {...register('dueDate')}
        />
        <span id={`${id}-due-error`} className="field-error">
          {errors.dueDate?.message}
        </span>
        {initial && !derived && showStatus && (
          <>
            <label htmlFor={`${id}-status`}>상태</label>
            <select
              id={`${id}-status`}
              aria-invalid={Boolean(errors.status)}
              aria-describedby={`${id}-status-error`}
              {...register('status')}
            >
              <option value="TODO">할 일</option>
              <option value="IN_PROGRESS">진행 중</option>
              <option value="DONE">완료</option>
            </select>
            <span id={`${id}-status-error`} className="field-error">
              {errors.status?.message}
            </span>
          </>
        )}
        {derived && (
          <p className="form-hint">
            메인 작업의 상태와 진행률은 하위 작업에서 자동으로 계산합니다.
            메인의 난이도는 하위 최고 난이도로 자동 계산하며 전체 진행률에 중복
            반영하지 않습니다.
          </p>
        )}
        <div className="form-actions">
          <button className="button" type="button" onClick={onCancel}>
            취소
          </button>
          <button className="button primary" type="submit">
            <PendingLabel pending={busy} pendingText="저장 중…">
              {submitLabel}
            </PendingLabel>
          </button>
        </div>
      </fieldset>
    </form>
  );
}
