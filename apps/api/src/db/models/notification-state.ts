import { Schema, model, type Types } from 'mongoose';
interface NotificationStateRecord {
  userId: Types.ObjectId;
  readKeys: string[];
  readThrough: Date;
}
const schema = new Schema<NotificationStateRecord>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, unique: true },
    readKeys: { type: [String], default: [] },
    readThrough: { type: Date, default: () => new Date(0) },
  },
  { strict: 'throw' },
);
export const NotificationState = model<NotificationStateRecord>(
  'NotificationState',
  schema,
);
