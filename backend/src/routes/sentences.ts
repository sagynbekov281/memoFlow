import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { checkSentence } from '../lib/ai';
import { useAi } from '../lib/quota';
import { bump } from '../lib/activity';
import { addSkill } from '../lib/skills';
import { Word } from '../models/Word';

const router = Router();

router.get(
  '/task',
  asyncHandler(async (req, res) => {
    const q = z.object({ language: z.enum(LANGUAGE_CODES).optional(), count: z.coerce.number().int().min(1).max(3).default(2) }).parse(req.query);
    const language = q.language ?? req.user.activeLanguage;
    const sampled = await Word.aggregate([{ $match: { user: req.user._id, language } }, { $sample: { size: q.count } }, { $project: { _id: 1 } }]);
    if (!sampled.length) throw new HttpError(400, 'Добавьте слова в словарь, чтобы составлять предложения');
    const words = await Word.find({ _id: { $in: sampled.map((s) => s._id) } });
    res.json({ language, words });
  })
);

router.post(
  '/check',
  asyncHandler(async (req, res) => {
    const b = z
      .object({
        language: z.enum(LANGUAGE_CODES),
        words: z.array(z.string().trim().min(1).max(300)).min(1).max(5),
        wordIds: z.array(z.string()).max(5).optional(),
        sentence: z.string().trim().min(2).max(500),
      })
      .parse(req.body);
    const result = await useAi(req.user, () => checkSentence(b.language, b.words, b.sentence));
    await bump(req.user, 'sentences');
    if (b.wordIds && result.score >= 70) {
      for (const u of result.usedWords) {
        const idx = b.words.findIndex((w) => w.toLowerCase() === u.word.toLowerCase());
        if (u.used && idx >= 0 && b.wordIds[idx]) await addSkill(req.user._id, b.wordIds[idx], 'production');
      }
    }
    res.json(result);
  })
);

export default router;
