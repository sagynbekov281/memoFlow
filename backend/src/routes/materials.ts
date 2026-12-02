import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler, HttpError } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { extractVocabulary, MaterialInput } from '../lib/ai';
import { useAi } from '../lib/quota';
import { transcribe } from '../lib/stt';
import { bump } from '../lib/activity';
import { config } from '../config';
import { Word, makeTextKey } from '../models/Word';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'text/html', 'application/json'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

/** Загрузка PDF, TXT, изображений (фото страниц учебника) → список слов для добавления в словарь. */
router.post(
  '/extract',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Файл не получен');
    const b = z
      .object({ language: z.enum(LANGUAGE_CODES).optional(), max: z.coerce.number().int().min(5).max(60).default(30) })
      .parse(req.body);
    const language = b.language ?? req.user.activeLanguage;
    const mime = req.file.mimetype;
    const name = req.file.originalname.toLowerCase();

    let input: MaterialInput;
    if (mime === 'application/pdf' || name.endsWith('.pdf')) {
      input = { kind: 'pdf', base64: req.file.buffer.toString('base64') };
    } else if ((IMAGE_TYPES as readonly string[]).includes(mime)) {
      input = { kind: 'image', base64: req.file.buffer.toString('base64'), mediaType: mime as (typeof IMAGE_TYPES)[number] };
    } else if (TEXT_TYPES.includes(mime) || /\.(txt|md|csv|srt|html?)$/.test(name)) {
      const text = req.file.buffer.toString('utf8').slice(0, 40000);
      if (text.trim().length < 20) throw new HttpError(400, 'В файле слишком мало текста');
      input = { kind: 'text', text };
    } else {
      throw new HttpError(415, 'Поддерживаются PDF, TXT, MD, CSV и изображения (JPG, PNG, WEBP). Для Word сохраните файл как PDF.');
    }

    const r = await useAi(req.user, () => extractVocabulary(language, input, b.max));
    const existing = await Word.find({ user: req.user._id, language }).select('textKey');
    const keys = new Set(existing.map((w) => w.textKey));
    const seen = new Set<string>();
    const words = r.words
      .filter((w) => w.text.trim())
      .filter((w) => {
        const k = makeTextKey(w.text);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .map((w) => ({ ...w, exists: keys.has(makeTextKey(w.text)) }));
    res.json({ language, words });
  })
);

/** Голосовой блокнот: произнесённое слово → текст для новой записи. */
router.post(
  '/voice',
  upload.single('audio'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Нет аудиозаписи');
    const b = z.object({ language: z.enum(LANGUAGE_CODES).optional() }).parse(req.body);
    const language = b.language ?? req.user.activeLanguage;
    await bump(req.user, 'sttCalls', 1, config.STT_DAILY_LIMIT);
    try {
      const text = await transcribe(req.file.buffer, req.file.originalname, req.file.mimetype, language);
      res.json({ text: text.replace(/[.!?。！？]+$/u, '').trim(), language });
    } catch (e) {
      await bump(req.user, 'sttCalls', -1).catch(() => undefined);
      throw e;
    }
  })
);

export default router;
