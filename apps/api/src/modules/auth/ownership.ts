import { Project } from '../../db/models/project.js';
import { ApiError } from '../../middleware/errors.js';

/** 인증된 서버의 userId만 전달합니다. 본인 소유 조건을 DB 쿼리에 포함합니다. */
export async function findOwnedProject(projectId: string, userId: string) {
  if (!/^[a-f0-9]{24}$/i.test(projectId) || !/^[a-f0-9]{24}$/i.test(userId))
    throw new ApiError(404, 'NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
  const project = await Project.findOne({ _id: projectId, ownerId: userId });
  if (!project)
    throw new ApiError(404, 'NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
  return project;
}

export async function findAccessibleProject(projectId: string, userId: string) {
  if (!/^[a-f0-9]{24}$/i.test(projectId) || !/^[a-f0-9]{24}$/i.test(userId))
    throw new ApiError(404, 'NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
  const project = await Project.findOne({
    _id: projectId,
    $or: [{ ownerId: userId }, { memberIds: userId }],
  });
  if (!project)
    throw new ApiError(404, 'NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
  return project;
}
