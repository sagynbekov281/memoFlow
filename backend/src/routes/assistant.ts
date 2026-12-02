import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { chat } from '../lib/ai';
import { useAi } from '../lib/quota';
import { Word } from '../models/Word';

const router = Router();

router.post(
  '/chat',
  asyncHandler(async (req, res) => {
    const b = z
      .object({
        language: z.enum(LANGUAGE_CODES).optional(),
        wordId: z.string().optional(),
        messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(2000) })).min(1).max(30),
      })
      .parse(req.body);
    let language = b.language ?? req.user.activeLanguage;
    let word = null;
    if (b.wordId) {
      const w = await Word.findOne({ _id: objectId(b.wordId), user: req.user._id });
      if (w) {
        language = w.language;
        word = { text: w.text, translation: w.translation, grammar: w.grammar, meaning: w.meaning };
      }
    }
    const reply = await useAi(req.user, () => chat(language, b.messages, word));
    res.json({ reply });
  })
);

export default router;
