import { Types } from 'mongoose';
import { Counter, DailyActivity } from '../models/DailyActivity';
import { HttpError } from './http';

interface UserRef {
  _id: Types.ObjectId | string;
  timezone?: string | null;
}

export function dateKey(tz: string | null | undefined, d = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function shiftDate(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Увеличивает дневной счётчик. Если задан limit и он превышен — откатывает и бросает 429. */
export async function bump(user: UserRef, counter: Counter, by = 1, limit?: number) {
  const date = dateKey(user.timezone);
  const doc = await DailyActivity.findOneAndUpdate(
    { user: user._id, date },
    { $inc: { [counter]: by } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  if (limit !== undefined && doc[counter] > limit) {
    await DailyActivity.updateOne({ user: user._id, date }, { $inc: { [counter]: -by } });
    throw new HttpError(429, 'Дневной лимит исчерпан. Попробуйте завтра.', 'QUOTA');
  }
  return doc;
}
