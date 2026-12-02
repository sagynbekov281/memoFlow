import { HydratedDocument, InferSchemaType, Schema, model } from 'mongoose';
import { jsonPlugin } from './plugin';

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    nativeLanguage: { type: String, default: 'ru' },
    learningLanguages: { type: [String], default: ['en'] },
    activeLanguage: { type: String, default: 'en' },
    timezone: { type: String, default: 'UTC' },
    reminderTime: { type: String, default: null }, // "HH:mm" или null
    dailyGoal: {
      newWords: { type: Number, default: 10 },
      reviews: { type: Number, default: 20 },
      pronunciation: { type: Number, default: 5 },
    },
  },
  { timestamps: true }
);
userSchema.plugin(jsonPlugin);

export type IUser = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocument<IUser>;
export const User = model('User', userSchema);

export function publicUser(u: UserDoc) {
  return {
    id: String(u._id),
    email: u.email,
    name: u.name,
    nativeLanguage: u.nativeLanguage,
    learningLanguages: u.learningLanguages,
    activeLanguage: u.activeLanguage,
    timezone: u.timezone,
    reminderTime: u.reminderTime ?? null,
    dailyGoal: {
      newWords: u.dailyGoal?.newWords ?? 10,
      reviews: u.dailyGoal?.reviews ?? 20,
      pronunciation: u.dailyGoal?.pronunciation ?? 5,
    },
    createdAt: (u as unknown as { createdAt: Date }).createdAt,
  };
}
