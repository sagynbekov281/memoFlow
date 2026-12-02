import { Router } from 'express';
import { z } from 'zod';
import { FilterQuery } from 'mongoose';
import { asyncHandler, escapeRegex, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { analyzeWord, aiConfigured, Analysis, moreExamples, smartSearch } from '../lib/ai';
import { lookupDictionary } from '../lib/dictionary';
import { useAi } from '../lib/quota';
import { bump, dateKey, shiftDate } from '../lib/activity';
import { Folder } from '../models/Folder';
import { IWord, Word, makeTextKey } from '../models/Word';

const router = Router();

const text = z.string().trim().min(1).max(300);
const lang = z.enum(LANGUAGE_CODES);

router.post(
  '/dictionary',
  asyncHandler(async (req, res) => {
    const b = z.object({ text, language: lang }).parse(req.body);
    const analysis = await lookupDictionary(b.text, b.language);
    const key = makeTextKey(analysis.correctedText || b.text);
    const existing = await Word.findOne({ user: req.user._id, language: b.language, textKey: key }).select('_id');
    res.json({ analysis, existingWordId: existing ? String(existing._id) : null });
  })
);

router.post(
  '/analyze',
  asyncHandler(async (req, res) => {
    const b = z.object({ text, language: lang }).parse(req.body);
    const analysis = await useAi(req.user, () => analyzeWord(b.text, b.language));
    const key = makeTextKey(analysis.correctedText || b.text);
    const existing = await Word.findOne({ user: req.user._id, language: b.language, textKey: key }).select('_id');
    res.json({ analysis, existingWordId: existing ? String(existing._id) : null });
  })
);

const analysisInput = z
  .object({
    translation: z.string().max(500),
    meaning: z.string().max(1500),
    partOfSpeech: z.string().max(100),
    transcription: z.string().max(200),
    grammar: z.string().max(3000),
    usage: z.string().max(2000),
    examples: z.array(z.object({ text: z.string().max(500), translation: z.string().max(500) })).max(10),
    synonyms: z.array(z.string().max(100)).max(15),
  })
  .partial();

const createSchema = z.object({
  text,
  language: lang,
  folderId: z.string().nullish(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  notes: z.string().max(2000).optional(),
  translation: z.string().max(500).optional(),
  analysis: analysisInput.optional(),
  skipAnalysis: z.boolean().optional(),
});

async function checkFolder(userId: unknown, folderId?: string | null) {
  if (!folderId) return null;
  const id = objectId(folderId);
  const f = await Folder.exists({ _id: id, user: userId });
  if (!f) throw new HttpError(404, 'Папка не найдена');
  return id;
}

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = createSchema.parse(req.body);
    const folder = await checkFolder(req.user._id, b.folderId);
    const textKey = makeTextKey(b.text);
    if (await Word.exists({ user: req.user._id, language: b.language, textKey })) {
      throw new HttpError(409, 'Это слово уже есть в словаре', 'DUPLICATE');
    }

    let data: Partial<Analysis> | undefined = b.analysis;
    let analyzed = Boolean(b.analysis);
    if (!data && !b.skipAnalysis && aiConfigured()) {
      try {
        data = await useAi(req.user, () => analyzeWord(b.text, b.language));
        analyzed = true;
      } catch {
        analyzed = false; // сохраняем слово без разбора, его можно запросить позже
      }
    }

    const word = await Word.create({
      user: req.user._id,
      language: b.language,
      text: b.text,
      textKey,
      folder,
      tags: b.tags ?? [],
      notes: b.notes ?? '',
      analyzed,
      translation: b.translation ?? data?.translation ?? '',
      meaning: data?.meaning ?? '',
      partOfSpeech: data?.partOfSpeech ?? '',
      transcription: data?.transcription ?? '',
      grammar: data?.grammar ?? '',
      usage: data?.usage ?? '',
      examples: data?.examples ?? [],
      synonyms: data?.synonyms ?? [],
    });
    await bump(req.user, 'newWords');
    res.status(201).json({ word });
  })
);

const listQuery = z.object({
  language: lang.optional(),
  folder: z.string().optional(), // id или "none"
  status: z.enum(['new', 'learning', 'learned']).optional(),
  tag: z.string().optional(),
  q: z.string().max(100).optional(),
  sort: z.enum(['new', 'old', 'az', 'weak', 'due']).default('new'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const filter: FilterQuery<IWord> = { user: req.user._id };
    if (q.language) filter.language = q.language;
    if (q.status) filter.status = q.status;
    if (q.tag) filter.tags = q.tag;
    if (q.folder === 'none') filter.folder = null;
    else if (q.folder) filter.folder = objectId(q.folder);
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ text: rx }, { translation: rx }];
    }
    const sorts = {
      new: { createdAt: -1 },
      old: { createdAt: 1 },
      az: { textKey: 1 },
      weak: { 'stats.wrong': -1, 'srs.ease': 1 },
      due: { 'srs.dueAt': 1 },
    } as const;
    const [items, total] = await Promise.all([
      Word.find(filter)
        .sort(sorts[q.sort] as Record<string, 1 | -1>)
        .skip((q.page - 1) * q.limit)
        .limit(q.limit),
      Word.countDocuments(filter),
    ]);
    res.json({ items, total, page: q.page, limit: q.limit });
  })
);

async function mine(req: { user: { _id: unknown }; params: Record<string, string> }) {
  const w = await Word.findOne({ _id: objectId(req.params.id), user: req.user._id });
  if (!w) throw new HttpError(404, 'Слово не найдено');
  return w;
}

function hashStr(s: string) {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Слово дня: выбираем из слов, которые ученик чаще всего забывает или вспоминает медленно. */
router.get(
  '/word-of-day',
  asyncHandler(async (req, res) => {
    const q = z.object({ language: lang.optional(), days: z.coerce.number().int().min(1).max(7).default(1) }).parse(req.query);
    const language = q.language ?? req.user.activeLanguage;
    const all = await Word.find({ user: req.user._id, language }).limit(1000);
    if (!all.length) return res.json({ items: [] });
    const scored = all
      .map((w) => ({
        w,
        score:
          (w.stats?.wrong ?? 0) * 2 + (w.srs?.lapses ?? 0) * 3 + (w.status === 'learning' ? 1 : 0) + ((w.stats?.avgTimeMs ?? 0) > 8000 ? 2 : 0) - (w.stats?.correct ?? 0) * 0.3,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.min(7, all.length));
    const today = dateKey(req.user.timezone);
    const base = hashStr(today + String(req.user._id)) % scored.length;
    const items = Array.from({ length: Math.min(q.days, scored.length) }, (_, i) => {
      const { w } = scored[(base + i) % scored.length];
      const reason =
        (w.stats?.wrong ?? 0) > 0 || (w.srs?.lapses ?? 0) > 0
          ? 'Ты часто забываешь это слово'
          : (w.stats?.avgTimeMs ?? 0) > 8000
            ? 'Ты вспоминаешь его слишком медленно'
            : w.status === 'new'
              ? 'Новое слово — самое время запомнить'
              : 'Пора освежить его в памяти';
      return { date: shiftDate(today, i), reason, word: w };
    });
    res.json({ items });
  })
);

/** Умный поиск: по смыслу в своём словаре + подсказки новых выражений. */
router.post(
  '/smart-search',
  asyncHandler(async (req, res) => {
    const b = z.object({ query: z.string().trim().min(2).max(200), language: lang }).parse(req.body);
    const words = await Word.find({ user: req.user._id, language: b.language }).select('text translation textKey').limit(400);
    const r = await useAi(req.user, () => smartSearch(b.language, b.query, words.map((w) => ({ id: String(w._id), text: w.text, translation: w.translation }))));
    const valid = new Set(words.map((w) => String(w._id)));
    const ids = r.matchIds.filter((id) => valid.has(id));
    const docs = ids.length ? await Word.find({ _id: { $in: ids }, user: req.user._id }) : [];
    const byId = new Map(docs.map((d) => [String(d._id), d]));
    const keys = new Set(words.map((w) => w.textKey));
    res.json({
      matches: ids.map((id) => byId.get(id)).filter(Boolean),
      suggestions: r.suggestions.filter((s) => s.text && !keys.has(makeTextKey(s.text))),
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ word: await mine(req) });
  })
);

const patchSchema = analysisInput.extend({
  text: text.optional(),
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  folderId: z.string().nullable().optional(),
});

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const b = patchSchema.parse(req.body);
    const w = await mine(req);
    const { folderId, text: newText, ...rest } = b;
    if (newText !== undefined) {
      w.text = newText;
      w.textKey = makeTextKey(newText);
    }
    if (folderId !== undefined) w.folder = (await checkFolder(req.user._id, folderId)) as never;
    Object.assign(w, rest);
    await w.save();
    res.json({ word: w });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const r = await Word.deleteOne({ _id: objectId(req.params.id), user: req.user._id });
    if (!r.deletedCount) throw new HttpError(404, 'Слово не найдено');
    res.json({ ok: true });
  })
);

router.post(
  '/:id/refresh-analysis',
  asyncHandler(async (req, res) => {
    const w = await mine(req);
    const a = await useAi(req.user, () => analyzeWord(w.text, w.language));
    w.translation = a.translation || w.translation;
    w.meaning = a.meaning;
    w.partOfSpeech = a.partOfSpeech;
    w.transcription = a.transcription;
    w.grammar = a.grammar;
    w.usage = a.usage;
    w.set('examples', a.examples);
    w.synonyms = a.synonyms;
    w.analyzed = true;
    await w.save();
    res.json({ word: w });
  })
);

router.post(
  '/:id/more-examples',
  asyncHandler(async (req, res) => {
    const w = await mine(req);
    const extra = await useAi(req.user, () => moreExamples(w.text, w.language, w.examples.map((e) => e.text ?? '')));
    w.set('examples', [...w.examples.map((e) => ({ text: e.text, translation: e.translation })), ...extra].slice(0, 12));
    await w.save();
    res.json({ word: w });
  })
);

export default router;
