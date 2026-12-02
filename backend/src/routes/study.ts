import { Router } from 'express';
import { z } from 'zod';
import { FilterQuery } from 'mongoose';
import { asyncHandler, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { adjustRating, applyReview, statusOf } from '../lib/srs';
import { addSkill } from '../lib/skills';
import { bump } from '../lib/activity';
import { IWord, Word } from '../models/Word';

const router = Router();

const queueQuery = z.object({
  language: z.enum(LANGUAGE_CODES).optional(),
  folder: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  mode: z.enum(['due', 'practice']).default('due'),
});

function baseFilter(user: { _id: unknown; activeLanguage: string }, language?: string, folder?: string): FilterQuery<IWord> {
  const f: FilterQuery<IWord> = { user: user._id, language: language ?? user.activeLanguage };
  if (folder) f.folder = objectId(folder);
  return f;
}

router.get(
  '/queue',
  asyncHandler(async (req, res) => {
    const q = queueQuery.parse(req.query);
    const base = baseFilter(req.user, q.language, q.folder);
    const now = new Date();
    const dueFilter = { ...base, status: { $ne: 'new' }, 'srs.dueAt': { $lte: now } };
    const [dueCount, newCount] = await Promise.all([Word.countDocuments(dueFilter), Word.countDocuments({ ...base, status: 'new' })]);

    let items;
    if (q.mode === 'practice') {
      const sampled = await Word.aggregate([{ $match: base }, { $sample: { size: q.limit } }, { $project: { _id: 1 } }]);
      items = await Word.find({ _id: { $in: sampled.map((s) => s._id) } });
    } else {
      const due = await Word.find(dueFilter).sort({ 'srs.dueAt': 1 }).limit(q.limit);
      const newLimit = Math.min(q.limit - due.length, 10);
      const fresh = newLimit > 0 ? await Word.find({ ...base, status: 'new' }).sort({ createdAt: 1 }).limit(newLimit) : [];
      items = [...due, ...fresh];
    }
    res.json({ items, dueCount, newCount });
  })
);

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const q = z.object({ language: z.enum(LANGUAGE_CODES).optional() }).parse(req.query);
    const base = baseFilter(req.user, q.language);
    const [due, fresh, total] = await Promise.all([
      Word.countDocuments({ ...base, status: { $ne: 'new' }, 'srs.dueAt': { $lte: new Date() } }),
      Word.countDocuments({ ...base, status: 'new' }),
      Word.countDocuments(base),
    ]);
    res.json({ due, new: fresh, total });
  })
);

router.post(
  '/review',
  asyncHandler(async (req, res) => {
    const b = z
      .object({
        wordId: z.string(),
        rating: z.enum(['again', 'hard', 'good', 'easy']),
        direction: z.enum(['recognize', 'recall']).default('recognize'),
        timeMs: z.number().int().min(0).max(600000).optional(),
      })
      .parse(req.body);
    const w = await Word.findOne({ _id: objectId(b.wordId), user: req.user._id });
    if (!w) throw new HttpError(404, 'Слово не найдено');

    const rating = adjustRating(b.rating, b.timeMs);
    const next = applyReview(
      { ease: w.srs?.ease ?? 2.5, interval: w.srs?.interval ?? 0, repetitions: w.srs?.repetitions ?? 0, lapses: w.srs?.lapses ?? 0, dueAt: w.srs?.dueAt ?? new Date(), lastReviewedAt: w.srs?.lastReviewedAt ?? null },
      rating
    );
    w.set('srs', next);
    w.status = statusOf(next);
    if (rating === 'again') w.set('stats.wrong', (w.stats?.wrong ?? 0) + 1);
    else w.set('stats.correct', (w.stats?.correct ?? 0) + 1);
    if (b.timeMs && rating !== 'again') {
      const prev = w.stats?.avgTimeMs;
      w.set('stats.avgTimeMs', Math.round(prev ? prev * 0.7 + b.timeMs * 0.3 : b.timeMs));
    }
    await w.save();
    await bump(req.user, 'reviews');
    if (rating !== 'again') await addSkill(req.user._id, w._id, b.direction === 'recall' ? 'recall' : 'recognition');

    const fresh = await Word.findById(w._id);
    res.json({ word: fresh, adjusted: rating !== b.rating ? { from: b.rating, to: rating } : null });
  })
);

export default router;
