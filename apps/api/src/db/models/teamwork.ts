import { Schema, model, type Types } from 'mongoose';
import { batteryScore } from '@priotime/shared';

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

export async function reputation(ids: string[]) {
  const reviews = await PeerReview.find({ targetId: { $in: ids } })
    .select('targetId scores')
    .lean();
  return new Map(
    ids.map((id) => {
      const received = reviews.filter(
        (review) => review.targetId.toString() === id,
      );
      return [
        id,
        { battery: batteryScore(received), reviewCount: received.length },
      ] as const;
    }),
  );
}
