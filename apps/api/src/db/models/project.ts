import type { TeamRequest, ProjectEvent } from '@priotime/shared';
import { randomUUID } from 'node:crypto';
import { Schema, model, type Types, type HydratedDocument } from 'mongoose';
import {
  createProjectSchema,
  dateOnlySchema,
  deriveTaskStatuses,
  getActiveTasks,
  getStats,
  projectResponseSchema,
  taskListSchema,
  type Task,
} from '@priotime/shared';

export interface ProjectRecord {
  memberIds: Types.ObjectId[];
  ownerId: Types.ObjectId;
  title: string;
  description: string;
  dueDate: string | null;
  status: 'active' | 'archived' | 'completed';
  completedAt: Date | null;
  reviewParticipantIds: Types.ObjectId[];
  requests: TeamRequest[];
  events: ProjectEvent[];
  tasks: Task[];
  createdAt: Date;
  updatedAt: Date;
  __v?: number;
}
const dateField = {
  type: String,
  default: null,
  validate: {
    validator: (value: string | null) =>
      value === null || dateOnlySchema.safeParse(value).success,
    message: '실제 존재하는 YYYY-MM-DD 날짜를 입력하세요.',
  },
};
const taskSchema = new Schema<Task>(
  {
    id: { type: String, default: () => randomUUID(), required: true },
    parentId: { type: String, default: null },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 2000 },
    status: {
      type: String,
      enum: ['TODO', 'IN_PROGRESS', 'DONE'],
      default: 'TODO',
      required: true,
    },
    weight: { type: Number, enum: [1, 2, 3], default: 1, required: true },
    startDate: dateField,
    dueDate: dateField,
    order: {
      type: Number,
      default: 0,
      required: true,
      validate: Number.isInteger,
    },
    assigneeId: { type: String, default: null },
    source: {
      type: String,
      enum: ['manual', 'ai'],
      default: 'manual',
      required: true,
    },
    deletedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, immutable: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false, strict: 'throw', timestamps: true },
);

const requestSchema = new Schema<TeamRequest>(
  {
    id: { type: String, required: true },
    requesterId: { type: String, required: true },
    taskId: { type: String, required: true },
    kind: {
      type: String,
      enum: ['change', 'delete', 'claim', 'add', 'subtasks'],
      required: true,
    },
    payload: { type: Schema.Types.Mixed, required: true },
    fingerprint: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'rejected', 'cancelled'],
      required: true,
    },
    createdAt: { type: String, required: true },
    resolvedAt: String,
    reviewerId: String,
  },
  { _id: false, strict: 'throw', minimize: false },
);
const eventSchema = new Schema<ProjectEvent>(
  {
    id: { type: String, required: true },
    recipientIds: { type: [String], required: true },
    title: { type: String, required: true },
    detail: { type: String, default: '' },
    href: { type: String, required: true },
    createdAt: { type: String, required: true },
  },
  { _id: false, strict: 'throw' },
);
const projectSchema = new Schema<ProjectRecord>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true },
    memberIds: { type: [Schema.Types.ObjectId], default: [] },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, default: '', maxlength: 2000 },
    dueDate: dateField,
    status: {
      type: String,
      enum: ['active', 'archived', 'completed'],
      default: 'active',
      required: true,
    },
    completedAt: { type: Date, default: null },
    reviewParticipantIds: { type: [Schema.Types.ObjectId], default: [] },
    requests: { type: [requestSchema], default: [] },
    events: { type: [eventSchema], default: [] },
    tasks: {
      type: [taskSchema],
      default: [],
      validate: {
        validator: (tasks: Task[]) => taskListSchema.safeParse(tasks).success,
        message: '작업의 ID·2단계 계층·날짜·최대 200개 제한을 확인하세요.',
      },
    },
    createdAt: { type: Date, default: Date.now, immutable: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, strict: 'throw', optimisticConcurrency: true },
);
projectSchema.index({ ownerId: 1, status: 1, updatedAt: -1 });
projectSchema.index({ memberIds: 1, status: 1, updatedAt: -1 });
projectSchema.index({ 'events.recipientIds': 1 });
projectSchema.pre('validate', function () {
  this.tasks.forEach((task) => {
    if (task.parentId === null) task.assigneeId = null;
  });
  const rootIds = new Set(
    this.tasks.filter((task) => task.parentId === null).map((task) => task.id),
  );
  for (const request of this.requests ?? [])
    if (
      request.kind === 'claim' &&
      request.status === 'pending' &&
      rootIds.has(request.taskId)
    ) {
      request.status = 'cancelled';
      request.resolvedAt = new Date().toISOString();
    }
  const normalized = deriveTaskStatuses(this.toObject().tasks);
  normalized.forEach((next, index) => {
    const current = this.tasks[index];
    if (!current) return;
    current.status = next.status;
    current.weight = next.weight;
    current.completedAt = next.completedAt;
    current.updatedAt = next.updatedAt;
  });
});
export const Project = model<ProjectRecord>('Project', projectSchema);

/** 저장 전 문서만 생성합니다. 호출만으로 DB에 쓰지 않으며 ownerId는 인증 서버가 제공합니다. */
export function createProjectDocument(
  ownerId: string,
  input: unknown,
  now = new Date(),
) {
  const parsed = createProjectSchema.parse(input);
  const ids = new Map(parsed.tasks.map((task) => [task.tempId, randomUUID()]));
  const tasks: Task[] = parsed.tasks.map(
    ({ tempId, parentTempId, ...task }) => ({
      ...task,
      id: ids.get(tempId)!,
      parentId: parentTempId === null ? null : ids.get(parentTempId)!,
      status: 'TODO',
      deletedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    }),
  );
  return new Project({
    ownerId,
    title: parsed.title,
    description: parsed.description,
    dueDate: parsed.dueDate,
    status: 'active',
    tasks,
    createdAt: now,
    updatedAt: now,
  });
}

export function serializeProject(
  project: HydratedDocument<ProjectRecord>,
  today?: string,
) {
  return projectResponseSchema.parse({
    data: {
      id: project._id.toHexString(),
      title: project.title,
      description: project.description,
      dueDate: project.dueDate,
      status: project.status,
      version: project.__v ?? 0,
      pmId: project.ownerId.toString(),
      pendingApprovalCount: (project.requests ?? []).filter(
        (request) => request.status === 'pending',
      ).length,
      completedAt: project.completedAt?.toISOString() ?? null,
      tasks: getActiveTasks(deriveTaskStatuses(project.toObject().tasks)).map(
        (task) =>
          task.parentId === null
            ? { ...task, startDate: task.startDate ?? null, assigneeId: null }
            : { ...task, startDate: task.startDate ?? null },
      ),
      stats: getStats(project.tasks, today),
    },
  });
}
