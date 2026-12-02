import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { compareTexts } from '../lib/text';
import { transcribe } from '../lib/stt';
import { pronunciationTips, aiConfigured } from '../lib/ai';
import { useAi } from '../lib/quota';
import { bump } from '../lib/activity';
import { addSkill } from '../lib/skills';
import { config } from '../config';
import { Word } from '../models/Word';
import { PronunciationAttempt } from '../models/PronunciationAttempt';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

const bodySchema = z.object({
  language: z.enum(LANGUAGE_CODES).optional(),
  wordId: z.string().optional(),
  text: z.string().trim().max(300).optional(),
});

router.post(
  '/check',
  upload.single('audio'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Нет аудиозаписи');
    const b = bodySchema.parse(req.body);

    let expected = b.text ?? '';
    let language = b.language ?? req.user.activeLanguage;
    let wordId: ReturnType<typeof objectId> | null = null;
    if (b.wordId) {
      const w = await Word.findOne({ _id: objectId(b.wordId), user: req.user._id });
      if (!w) throw new HttpError(404, 'Слово не найдено');
      expected = w.text;
      language = w.language;
      wordId = w._id as never;
    }
    if (!expected) throw new HttpError(400, 'Не указано, что нужно произнести');

    await bump(req.user, 'sttCalls', 1, config.STT_DAILY_LIMIT);
    let transcript: string;
    try {
      transcript = await transcribe(req.file.buffer, req.file.originalname, req.file.mimetype, language);
    } catch (e) {
      await bump(req.user, 'sttCalls', -1).catch(() => undefined);
      throw e;
    }

    const { score, tokens } = compareTexts(expected, transcript, language);
    const attempt = await PronunciationAttempt.create({ user: req.user._id, word: wordId, language, expected, transcript, score });
    if (wordId) {
      await Word.updateOne({ _id: wordId, $or: [{ pronunciationBest: null }, { pronunciationBest: { $lt: score } }] }, { pronunciationBest: score });
    }
    await bump(req.user, 'pronunciation');
    if (wordId && score >= 80) await addSkill(req.user._id, wordId, 'speaking');

    let tips = '';
    if (score < 90 && aiConfigured()) {
      const problems = tokens.filter((t) => t.status !== 'ok').map((t) => t.expected);
      tips = await useAi(req.user, () => pronunciationTips(language, expected, transcript, problems)).catch(() => '');
    }

    res.json({ attemptId: String(attempt._id), score, expected, transcript, tokens, tips });
  })
);

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const q = z.object({ wordId: z.string().optional() }).parse(req.query);
    const filter: Record<string, unknown> = { user: req.user._id };
    if (q.wordId) filter.word = objectId(q.wordId);
    const items = await PronunciationAttempt.find(filter).sort({ createdAt: -1 }).limit(30);
    res.json({ items });
  })
);

export default router;
