import { Schema, model, type Types } from 'mongoose';
import { batteryScore } from '@priotime/shared';
import { Project } from './project.js';

interface NoteRecord {
  projectId: Types.ObjectId;
  userId: Types.ObjectId;
  note: string;
}
const noteSchema = new Schema<NoteRecord>(
  {
    projectId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    note: { type: String, default: '' },
  },
  { timestamps: true, strict: 'throw' },
);
noteSchema.index({ projectId: 1, userId: 1 }, { unique: true });
export const PersonalNote = model<NoteRecord>('PersonalNote', noteSchema);

interface MessageRecord {
  senderId: Types.ObjectId;
  recipientId: Types.ObjectId;
  text: string;
  createdAt: Date;
}
const messageSchema = new Schema<MessageRecord>(
  {
    senderId: { type: Schema.Types.ObjectId, required: true },
    recipientId: { type: Schema.Types.ObjectId, required: true },
    text: { type: String, required: true, maxlength: 1000 },
    createdAt: { type: Date, default: Date.now },
  },
  { strict: 'throw' },
);
messageSchema.index({ senderId: 1, recipientId: 1, _id: -1 });
messageSchema.index({ recipientId: 1, senderId: 1, _id: -1 });
export const Message = model<MessageRecord>('Message', messageSchema);

interface PeerReviewRecord {
  projectId: Types.ObjectId;
  reviewerId: Types.ObjectId;
  targetId: Types.ObjectId;
  scores: number[];
}
const reviewSchema = new Schema<PeerReviewRecord>(
  {
    projectId: { type: Schema.Types.ObjectId, required: true },
    reviewerId: { type: Schema.Types.ObjectId, required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    scores: {
      type: [Number],
      required: true,
      validate: (scores: number[]) =>
        scores.length === 6 &&
        scores.every(
          (score) => Number.isInteger(score) && score >= 1 && score <= 10,
        ),
    },
  },
  { timestamps: true, strict: 'throw' },
);
reviewSchema.index(
  { projectId: 1, reviewerId: 1, targetId: 1 },
  { unique: true },
);
reviewSchema.index({ targetId: 1 });
export const PeerReview = model<PeerReviewRecord>('PeerReview', reviewSchema);

// 공개 여부를 현재 제출 내역에서 계산해 마지막 동시 제출에도 누락 없이 반영합니다.
export async function publishedReviews(ids: string[]) {
  const reviews = await PeerReview.find({ targetId: { $in: ids } })
    .select('projectId reviewerId targetId scores')
    .lean();
  if (!reviews.length) return [];
  const projectIds = [
    ...new Set(reviews.map((review) => review.projectId.toString())),
  ];
  const [projects, submissions] = await Promise.all([
    Project.find({ _id: { $in: projectIds }, status: 'completed' })
      .select('reviewParticipantIds')
      .lean(),
    PeerReview.find({ projectId: { $in: projectIds } })
      .select('projectId reviewerId targetId scores')
      .lean(),
  ]);
  const pairs = new Set(
    submissions.map(
      (review) => `${review.projectId}:${review.reviewerId}:${review.targetId}`,
    ),
  );
  const published = new Set(
    projects
      .filter((project) => {
        const participants = [
          ...new Set((project.reviewParticipantIds ?? []).map(String)),
        ];
        return (
          participants.length > 1 &&
          participants.every((reviewer) =>
            participants.every(
              (target) =>
                reviewer === target ||
                pairs.has(`${project._id}:${reviewer}:${target}`),
            ),
          )
        );
      })
      .map((project) => project._id.toString()),
  );
  return submissions.filter(
    (review) =>
      published.has(review.projectId.toString()) &&
      ids.includes(review.targetId.toString()),
  );
}

export async function reputation(ids: string[]) {
  const reviews = await publishedReviews(ids);
  return new Map(
    ids.map((id) => {
      const received = reviews.filter(
        (review) => review.targetId.toString() === id,
      );
      return [
        id,
        {
          battery: batteryScore(received),
          reviewCount: received.length,
          reviewerCount: new Set(
            received.map((review) => review.reviewerId.toString()),
          ).size,
        },
      ] as const;
    }),
  );
}
