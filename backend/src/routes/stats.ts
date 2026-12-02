import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { dateKey, shiftDate } from '../lib/activity';
import { DailyActivity } from '../models/DailyActivity';
import { PronunciationAttempt } from '../models/PronunciationAttempt';
import { Word } from '../models/Word';

const router = Router();

const ACTIVE_FIELDS = ['newWords', 'reviews', 'pronunciation', 'tests', 'dictations', 'sentences', 'diary'] as const;

function isActive(d: Record<string, number>): boolean {
  return ACTIVE_FIELDS.some((f) => (d[f] ?? 0) > 0);
}

function streaks(days: Set<string>, today: string) {
  let current = 0;
  let cursor = days.has(today) ? today : shiftDate(today, -1);
  while (days.has(cursor)) {
    current++;
    cursor = shiftDate(cursor, -1);
  }
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev && shiftDate(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { current, best };
}

router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const q = z.object({ language: z.enum(LANGUAGE_CODES).optional() }).parse(req.query);
    const user = req.user;
    const language = q.language ?? user.activeLanguage;
    const today = dateKey(user.timezone);

    const [byStatus, acc, recent, due, activity, pron] = await Promise.all([
      Word.aggregate([{ $match: { user: user._id, language } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      Word.aggregate([{ $match: { user: user._id, language } }, { $group: { _id: null, c: { $sum: '$stats.correct' }, w: { $sum: '$stats.wrong' } } }]),
      Word.find({ user: user._id, language }).sort({ createdAt: -1 }).limit(5),
      Word.countDocuments({ user: user._id, language, status: { $ne: 'new' }, 'srs.dueAt': { $lte: new Date() } }),
      DailyActivity.find({ user: user._id, date: { $gte: shiftDate(today, -400) } }).lean(),
      PronunciationAttempt.aggregate([
        { $match: { user: user._id, language, createdAt: { $gte: new Date(Date.now() - 30 * 86400000) } } },
        { $group: { _id: null, avg: { $avg: '$score' }, n: { $sum: 1 } } },
      ]),
    ]);

    const totals = { words: 0, new: 0, learning: 0, learned: 0 };
    for (const s of byStatus) {
      totals[s._id as 'new' | 'learning' | 'learned'] = s.n;
      totals.words += s.n;
    }

    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const wf = { user: user._id, language };
    const [levels, newActive, newPassive, recentActive] = await Promise.all([
      Word.aggregate([{ $match: wf }, { $group: { _id: '$level', n: { $sum: 1 } } }]),
      Word.countDocuments({ ...wf, activeSince: { $gte: weekAgo } }),
      Word.countDocuments({ ...wf, passiveSince: { $gte: weekAgo } }),
      Word.find({ ...wf, level: 'active' }).sort({ activeSince: -1 }).limit(5),
    ]);
    const lv = { none: 0, passive: 0, active: 0 };
    for (const l of levels) lv[(l._id ?? 'none') as 'none' | 'passive' | 'active'] += l.n;

    const byDate = new Map(activity.map((a) => [a.date, a as unknown as Record<string, number>]));
    const activeDays = new Set(activity.filter((a) => isActive(a as unknown as Record<string, number>)).map((a) => a.date));
    const week = Array.from({ length: 7 }, (_, i) => {
      const date = shiftDate(today, i - 6);
      const d = byDate.get(date);
      return { date, newWords: d?.newWords ?? 0, reviews: d?.reviews ?? 0, pronunciation: d?.pronunciation ?? 0 };
    });
    const t = byDate.get(today);
    const goal = user.dailyGoal;
    const answered = (acc[0]?.c ?? 0) + (acc[0]?.w ?? 0);

    res.json({
      language,
      totals,
      dueCount: due,
      today: {
        newWords: t?.newWords ?? 0,
        reviews: t?.reviews ?? 0,
        pronunciation: t?.pronunciation ?? 0,
        tests: t?.tests ?? 0,
        goal: { newWords: goal?.newWords ?? 10, reviews: goal?.reviews ?? 20, pronunciation: goal?.pronunciation ?? 5 },
      },
      streak: streaks(activeDays, today),
      week,
      weekNewWords: week.reduce((s, d) => s + d.newWords, 0),
      accuracy: answered ? Math.round(((acc[0]?.c ?? 0) / answered) * 100) : null,
      avgPronunciation: pron[0] ? Math.round(pron[0].avg) : null,
      pronunciationAttempts: pron[0]?.n ?? 0,
      recentWords: recent,
      vocabulary: { ...lv, newActiveThisWeek: newActive, newPassiveThisWeek: newPassive, recentActive },
    });
  })
);

router.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const q = z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }).parse(req.query);
    const today = dateKey(req.user.timezone);
    const rows = await DailyActivity.find({ user: req.user._id, date: { $gte: shiftDate(today, -(q.days - 1)) } }).lean();
    const map = new Map(rows.map((r) => [r.date, r as unknown as Record<string, number>]));
    const items = Array.from({ length: q.days }, (_, i) => {
      const date = shiftDate(today, i - (q.days - 1));
      const d = map.get(date);
      return { date, newWords: d?.newWords ?? 0, reviews: d?.reviews ?? 0, pronunciation: d?.pronunciation ?? 0, tests: d?.tests ?? 0 };
    });
    res.json({ items });
  })
);

export default router;
