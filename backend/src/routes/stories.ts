import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { generateStory } from '../lib/ai';
import { useAi } from '../lib/quota';
import { Story } from '../models/Story';
import { Word } from '../models/Word';

const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = z.object({ language: z.enum(LANGUAGE_CODES).optional() }).parse(req.query);
    const filter: Record<string, unknown> = { user: req.user._id };
    if (q.language) filter.language = q.language;
    res.json({ items: await Story.find(filter).sort({ createdAt: -1 }).limit(50) });
  })
);

router.post(
  '/generate',
  asyncHandler(async (req, res) => {
    const b = z
      .object({
        language: z.enum(LANGUAGE_CODES).optional(),
        level: z.enum(['A1', 'A2', 'B1', 'B2', 'C1']).default('A2'),
        wordIds: z.array(z.string()).max(12).optional(),
        topic: z.string().trim().max(120).optional(),
        long: z.boolean().default(false),
      })
      .parse(req.body ?? {});
    const language = b.language ?? req.user.activeLanguage;

    let words: string[];
    if (b.wordIds?.length) {
      const docs = await Word.find({ _id: { $in: b.wordIds.map(objectId) }, user: req.user._id, language });
      words = docs.map((w) => w.text);
    } else {
      // по умолчанию берём слова, которые учатся хуже всего
      const docs = await Word.find({ user: req.user._id, language }).sort({ 'stats.wrong': -1, 'srs.ease': 1 }).limit(30);
      words = docs.sort(() => Math.random() - 0.5).slice(0, 6).map((w) => w.text);
    }
    if (words.length < 2) throw new HttpError(400, 'Добавьте хотя бы 2 слова, чтобы составить историю');

    const r = await useAi(req.user, () => generateStory(language, b.level, words, b.topic ?? '', b.long));
    const story = await Story.create({ user: req.user._id, language, level: b.level, title: r.title, text: r.text, translation: r.translation, words });
    res.status(201).json({ story });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const r = await Story.deleteOne({ _id: objectId(req.params.id), user: req.user._id });
    if (!r.deletedCount) throw new HttpError(404, 'История не найдена');
    res.json({ ok: true });
  })
);

export default router;
