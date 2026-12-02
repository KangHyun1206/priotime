import { Schema, model, type HydratedDocument } from 'mongoose';
import { publicUserSchema } from '@priotime/shared';
import { randomBytes } from 'node:crypto';

export interface UserRecord {
  handle?: string;
  email: string;
  displayName: string;
  passwordHash: string;
  password?: string;
  name?: string;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserRecord>(
  {
    handle: {
      type: String,
      lowercase: true,
      trim: true,
      maxlength: 32,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      validate: (email: string) =>
        publicUserSchema.shape.email.safeParse(email).success,
    },
    displayName: { type: String, required: true, trim: true, maxlength: 40 },
    passwordHash: { type: String, required: true, select: false },
    password: { type: String, select: false },
    name: { type: String, select: false },
    createdAt: { type: Date, default: Date.now, immutable: true },
    updatedAt: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
    strict: 'throw',
    toJSON: {
      transform: (_document, result) => {
        Reflect.deleteProperty(result, 'passwordHash');
        Reflect.deleteProperty(result, 'password');
        return result;
      },
    },
  },
);
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ handle: 1 }, { unique: true, sparse: true });
userSchema.pre('validate', function () {
  if (this.isNew && !this.handle)
    this.handle = `u_${randomBytes(6).toString('hex')}`;
});
export const User = model<UserRecord>('User', userSchema);

/** 공개 응답은 항상 허용 목록으로 구성합니다. toObject/lean 결과를 직접 반환하지 않습니다. */
export function serializeUser(user: HydratedDocument<UserRecord>) {
  return publicUserSchema.parse({
    id: user._id.toHexString(),
    handle: user.handle ?? `u_${user._id.toHexString()}`,
    email: user.email,
    displayName:
      user.displayName?.trim() ||
      user.name?.trim().slice(0, 40) ||
      `사용자_${user._id.toHexString().slice(-6)}`,
  });
}
