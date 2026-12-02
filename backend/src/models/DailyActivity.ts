import { Schema, Types, model } from 'mongoose';

export const COUNTERS = [
  'newWords',
  'reviews',
  'pronunciation',
  'tests',
  'dictations',
  'sentences',
  'diary',
  'aiCalls',
  'sttCalls',
] as const;
export type Counter = (typeof COUNTERS)[number];

const fields: Record<string, unknown> = {
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: String, required: true }, // YYYY-MM-DD в часовом поясе пользователя
};
for (const c of COUNTERS) fields[c] = { type: Number, default: 0 };

const schema = new Schema(fields);
schema.index({ user: 1, date: 1 }, { unique: true });

export type IDailyActivity = { user: Types.ObjectId; date: string } & Record<Counter, number>;
export const DailyActivity = model<IDailyActivity>('DailyActivity', schema);
