import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
  Project,
  createProjectDocument,
  serializeProject,
} from '../src/db/models/project.js';
import { User, serializeUser } from '../src/db/models/user.js';

const ownerId = new Types.ObjectId().toHexString();
const newTask = (extra: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  title: '작업',
  ...extra,
});

describe('Project 모델 — DB 미접속 문서 검증', () => {
  it('초안의 임시 ID를 서버 UUID로 바꾸며 모두 TODO로 초기화한다', async () => {
    const project = createProjectDocument(ownerId, {
      title: '프로젝트',
      ownerId: new Types.ObjectId().toHexString(),
      status: 'archived',
      version: 99,
      tasks: [
        { tempId: 'm1', parentTempId: null, title: '메인', status: 'DONE' },
        { tempId: 's1', parentTempId: 'm1', title: '서브' },
      ],
    });
    await project.validate();
    expect(project.ownerId.toHexString()).toBe(ownerId);
    expect(project.status).toBe('active');
    expect(project.tasks[0]?.id).not.toBe('m1');
    expect(project.tasks[1]?.parentId).toBe(project.tasks[0]?.id);
    expect(
      project.tasks.every(
        (task) =>
          task.status === 'TODO' &&
          task.deletedAt === null &&
          task.completedAt === null,
      ),
    ).toBe(true);
    expect(project.toObject()).not.toHaveProperty('version');
  });
  it('잘못된 초기 트리는 프로젝트 문서를 만들기 전에 거부한다', () => {
    expect(() =>
      createProjectDocument(ownerId, {
        title: '프로젝트',
        tasks: [{ tempId: 's1', parentTempId: 'missing', title: '서브' }],
      }),
    ).toThrow();
  });
  it('DB 모델에서도 참조 오류와 중복 ID를 거부한다', async () => {
    const duplicate = newTask();
    for (const tasks of [
      [newTask({ parentId: randomUUID() })],
      [duplicate, duplicate],
    ]) {
      await expect(
        new Project({ ownerId, title: '프로젝트', tasks }).validate(),
      ).rejects.toThrow();
    }
  });
  it('DB 모델에서 삭제 포함 201개·잘못된 날짜·가중치를 거부한다', async () => {
    for (const tasks of [
      Array.from({ length: 201 }, () => newTask({ deletedAt: new Date() })),
      [newTask({ dueDate: '2026-02-29' })],
      [newTask({ weight: 4 })],
    ]) {
      await expect(
        new Project({ ownerId, title: '프로젝트', tasks }).validate(),
      ).rejects.toThrow();
    }
  });
  it('저장 검증 전에 부모 상태를 파생한다', async () => {
    const parent = newTask({ status: 'DONE', weight: 3 });
    const project = new Project({
      ownerId,
      title: '프로젝트',
      tasks: [parent, newTask({ parentId: parent.id })],
    });
    await project.validate();
    expect(project.tasks[0]?.status).toBe('TODO');
    expect(project.tasks[0]?.completedAt).toBeNull();
  });
  it('직렬화는 삭제 항목과 내부 소유자·버전을 노출하지 않는다', async () => {
    const project = new Project({
      ownerId,
      title: '프로젝트',
      tasks: [newTask({ status: 'DONE' }), newTask({ deletedAt: new Date() })],
    });
    await project.validate();
    const response = serializeProject(project, '2026-11-20');
    expect(response.data.tasks).toHaveLength(1);
    expect(response.data.stats.progress).toBe(100);
    expect(response.data.version).toBe(0);
    expect(response.data).not.toHaveProperty('ownerId');
    expect(response.data).not.toHaveProperty('__v');
    expect(response.data.tasks[0]).not.toHaveProperty('deletedAt');
  });
  it('owner/status/updatedAt 인덱스와 낙관적 동시성 옵션을 선언한다', () => {
    expect(Project.schema.options.optimisticConcurrency).toBe(true);
    expect(
      Project.schema
        .indexes()
        .some(
          ([index]) =>
            index.ownerId === 1 && index.status === 1 && index.updatedAt === -1,
        ),
    ).toBe(true);
  });
});

describe('User 모델 — DB 미접속 문서 검증', () => {
  it('이메일을 정규화하고 공개 출력에 비밀번호 해시를 넣지 않는다', async () => {
    const user = new User({
      email: ' A@EXAMPLE.COM ',
      displayName: ' 이름 ',
      passwordHash: 'test-only-hash',
    });
    await user.validate();
    expect(serializeUser(user)).toEqual({
      id: user.id,
      handle: expect.stringMatching(/^u_[a-f0-9]{12}$/),
      email: 'a@example.com',
      displayName: '이름',
    });
    expect(user.toJSON()).not.toHaveProperty('passwordHash');
    expect(User.schema.path('passwordHash').options.select).toBe(false);
    expect(
      User.schema
        .indexes()
        .some(([index, options]) => index.email === 1 && options.unique),
    ).toBe(true);
  });
  it('해시 누락·잘못된 이메일·빈 이름을 거부한다', async () => {
    for (const fields of [
      { email: 'bad', displayName: '이름', passwordHash: 'hash' },
      { email: 'a@example.com', displayName: ' ', passwordHash: 'hash' },
      { email: 'a@example.com', displayName: '이름' },
    ]) {
      await expect(new User(fields).validate()).rejects.toThrow();
    }
  });
});
