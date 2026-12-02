import { Schema, model, type Types } from 'mongoose';

interface FriendshipRecord {
  pairKey: string;
  requesterId: Types.ObjectId;
  recipientId: Types.ObjectId;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: Date;
  updatedAt: Date;
}
const friendshipSchema = new Schema<FriendshipRecord>(
  {
    pairKey: { type: String, required: true, unique: true },
    requesterId: { type: Schema.Types.ObjectId, required: true },
    recipientId: { type: Schema.Types.ObjectId, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined'],
      default: 'pending',
    },
  },
  { timestamps: true, strict: 'throw' },
);
friendshipSchema.index({ recipientId: 1, status: 1 });
export const Friendship = model<FriendshipRecord>(
  'Friendship',
  friendshipSchema,
);

interface InvitationRecord {
  projectId: Types.ObjectId;
  inviterId: Types.ObjectId;
  inviteeId: Types.ObjectId;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  sentAt?: Date;
  projectTitle?: string;
}
const invitationSchema = new Schema<InvitationRecord>(
  {
    projectId: { type: Schema.Types.ObjectId, required: true },
    inviterId: { type: Schema.Types.ObjectId, required: true },
    inviteeId: { type: Schema.Types.ObjectId, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined'],
      default: 'pending',
    },
    expiresAt: { type: Date, required: true },
    sentAt: { type: Date },
    projectTitle: { type: String },
  },
  { timestamps: true, strict: 'throw' },
);
invitationSchema.index({ projectId: 1, inviteeId: 1 }, { unique: true });
invitationSchema.index({ inviteeId: 1, status: 1, expiresAt: 1 });
export const Invitation = model<InvitationRecord>(
  'Invitation',
  invitationSchema,
);
