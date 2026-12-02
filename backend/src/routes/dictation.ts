import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { generateDictation } from '../lib/ai';
import { useAi } from '../lib/quota';
import { bump } from '../lib/activity';
import { compareTexts } from '../lib/text';
import { Word } from '../models/Word';

const router = Router();

router.post(
  '/generate',
  asyncHandler(async (req, res) => {
    const b = z
      .object({ language: z.enum(LANGUAGE_CODES).optional(), level: z.enum(['A1', 'A2', 'B1', 'B2', 'C1']).default('A2') })
      .parse(req.body ?? {});
    const language = b.language ?? req.user.activeLanguage;
    const sampled = await Word.aggregate([{ $match: { user: req.user._id, language } }, { $sample: { size: 3 } }, { $project: { text: 1 } }]);
    const r = await useAi(req.user, () => generateDictation(language, b.level, sampled.map((s) => s.text as string)));
    res.json({ language, ...r });
  })
);

router.post(
  '/check',
  asyncHandler(async (req, res) => {
    const b = z
      .object({ language: z.enum(LANGUAGE_CODES), expected: z.string().trim().min(1).max(500), answer: z.string().max(500) })
      .parse(req.body);
    const { score, tokens } = compareTexts(b.expected, b.answer, b.language, true);
    await bump(req.user, 'dictations');
    res.json({ score, tokens, expected: b.expected });
  })
);

export default router;
