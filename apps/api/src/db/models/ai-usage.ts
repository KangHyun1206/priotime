import { Schema, model, type Types } from 'mongoose';
import { getToday } from '@priotime/shared';
import { ApiError } from '../../middleware/errors.js';

interface AiUsageRecord {
  userId: Types.ObjectId;
  day: string;
  count: number;
  expiresAt: Date;
}
const usageSchema = new Schema<AiUsageRecord>({
  userId: { type: Schema.Types.ObjectId, required: true },
  day: { type: String, required: true },
  count: { type: Number, required: true, min: 0 },
  expiresAt: { type: Date, required: true },
});
usageSchema.index({ userId: 1, day: 1 }, { unique: true });
usageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AiUsage = model<AiUsageRecord>('AiUsage', usageSchema);

export async function consumeAiQuota(
  userId: string,
  limit: number,
  now = new Date(),
) {
  if (!Number.isInteger(limit) || limit < 1)
    throw new Error('AI 호출 제한은 양의 정수여야 합니다.');
  await AiUsage.init();
  const filter = { userId, day: getToday(now), count: { $lt: limit } };
  try {
    await AiUsage.findOneAndUpdate(
      filter,
      {
        $inc: { count: 1 },
        $setOnInsert: {
          expiresAt: new Date(now.valueOf() + 48 * 60 * 60 * 1000),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    return;
  } catch (error: unknown) {
    if (!(
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ))
      throw error;
  }
  // 최초 생성 경쟁은 한 번 재시도하고, 이미 제한에 도달한 문서는 갱신하지 않습니다.
  const updated = await AiUsage.findOneAndUpdate(
    filter,
    { $inc: { count: 1 } },
    { returnDocument: 'after' },
  );
  if (!updated)
    throw new ApiError(
      429,
      'AI_DAILY_LIMIT',
      '오늘의 AI 사용 횟수를 모두 사용했습니다. 직접 만들기로 계속하거나 내일 다시 시도해주세요.',
    );
}
