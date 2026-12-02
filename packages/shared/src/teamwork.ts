import { z } from 'zod';

export const reviewCriteria = [
  '참여도',
  '맡은 일 이행',
  '결과물 완성도',
  '소통',
  '일정 준수',
  '기본 예의',
] as const;
export const reviewInputSchema = z.strictObject({
  targetId: z.string().regex(/^[a-f0-9]{24}$/i),
  scores: z.array(z.number().int().min(1).max(10)).length(6),
});
export const personalNoteSchema = z
  .string()
  .normalize()
  .refine(
    (value) => Array.from(value).length <= 20,
    '메모는 한글을 포함해 20자 이내로 입력하세요.',
  );
export const noteInputSchema = z.strictObject({ note: personalNoteSchema });
export const messageInputSchema = z.strictObject({
  text: z.string().trim().min(1).max(1000),
});
export type TeamRequest = {
  id: string;
  requesterId: string;
  taskId: string;
  kind: 'change' | 'delete' | 'claim' | 'add' | 'subtasks';
  payload: Record<string, unknown>;
  fingerprint: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt: string;
  resolvedAt?: string;
  reviewerId?: string;
};
export function batteryScore(
  reviews: readonly { scores: number[] }[],
): number | null {
  if (!reviews.length) return null;
  const sum = reviews.reduce(
    (total, review) => total + review.scores.reduce((a, b) => a + b, 0),
    0,
  );
  return Math.round(((sum / (reviews.length * 6) - 1) / 9) * 100);
}
export const difficultyGuide =
  '1 쉬움: 익숙한 단일 절차·명확한 해법. 2 보통: 여러 단계나 구성요소 연결·일부 판단 필요. 3 어려움: 낯선 기술·복잡한 설계·높은 불확실성. 작업 시간이나 분량과는 구분합니다. 하위가 있는 메인은 하위 최고 난이도를 자동 적용하며 진행률에는 리프만 반영합니다.';

export const teamResponseSchema = z.object({
  data: z.object({
    version: z.number().int().nonnegative(),
    requests: z.array(
      z.object({
        id: z.string(),
        requesterId: z.string(),
        taskId: z.string(),
        kind: z.enum(['change', 'delete', 'claim', 'add', 'subtasks']),
        payload: z.record(z.string(), z.unknown()),
        status: z.enum(['pending', 'accepted', 'rejected', 'cancelled']),
        createdAt: z.string(),
        resolvedAt: z.string().optional(),
        reviewerId: z.string().optional(),
      }),
    ),
    reviewedIds: z.array(z.string()),
    reviewParticipantIds: z.array(z.string()),
  }),
});
export const messagesResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      senderId: z.string(),
      text: z.string(),
      createdAt: z.string(),
    }),
  ),
});
export const notesResponseSchema = z.object({
  data: z.array(z.object({ projectId: z.string(), note: personalNoteSchema })),
});
