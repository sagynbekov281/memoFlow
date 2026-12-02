import { Types } from 'mongoose';
import { Word } from '../models/Word';

export type Skill = 'recognition' | 'recall' | 'speaking' | 'production';
export type Level = 'none' | 'passive' | 'active';

/**
 * Пассивный запас — слово узнаём и понимаем.
 * Активный запас — можем сами вспомнить, написать, сказать или использовать в предложении.
 */
export function levelOf(s: Partial<Record<Skill, number>>): Level {
  const recognition = s.recognition ?? 0;
  const recall = s.recall ?? 0;
  const use = (s.speaking ?? 0) + (s.production ?? 0);
  if (recall >= 2 || (recall >= 1 && use >= 1) || recall + use >= 3) return 'active';
  if (recognition + recall + use >= 2) return 'passive';
  return 'none';
}

export async function addSkill(userId: unknown, wordId: unknown, skill: Skill, by = 1) {
  const w = await Word.findOneAndUpdate({ _id: wordId, user: userId }, { $inc: { [`skills.${skill}`]: by } }, { new: true });
  if (!w) return;
  const level = levelOf(w.skills ?? {});
  if (level === w.level) return;
  const set: Record<string, unknown> = { level };
  if (level !== 'none' && !w.passiveSince) set.passiveSince = new Date();
  if (level === 'active' && !w.activeSince) set.activeSince = new Date();
  await Word.updateOne({ _id: w._id }, { $set: set });
}

export type { Types };
