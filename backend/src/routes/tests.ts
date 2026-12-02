import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { normalize } from '../lib/text';
import { bump } from '../lib/activity';
import { addSkill, Skill } from '../lib/skills';
import { IWord, Word } from '../models/Word';
import { Test } from '../models/Test';

const router = Router();
type QType = 'choice' | 'reverse' | 'typing' | 'listening';

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const genSchema = z.object({
  language: z.enum(LANGUAGE_CODES).optional(),
  folderId: z.string().optional(),
  count: z.number().int().min(3).max(30).default(10),
  types: z.array(z.enum(['choice', 'reverse', 'typing', 'listening'])).min(1).default(['choice', 'reverse', 'typing', 'listening']),
});

router.post(
  '/generate',
  asyncHandler(async (req, res) => {
    const b = genSchema.parse(req.body ?? {});
    const language = b.language ?? req.user.activeLanguage;
    const filter: Record<string, unknown> = { user: req.user._id, language };
    if (b.folderId) filter.folder = objectId(b.folderId);
    const all = (await Word.find(filter).limit(500)).filter((w) => w.translation);
    if (!all.length) throw new HttpError(400, 'Добавьте слова с переводом, чтобы пройти тест');

    // слабые слова чаще попадают в тест
    const weighted = all
      .map((w) => ({ w, k: (1 + (w.stats?.wrong ?? 0) * 2 + (w.status !== 'learned' ? 1 : 0) - (w.stats?.correct ?? 0) * 0.2) * Math.random() }))
      .sort((a, c) => c.k - a.k)
      .slice(0, b.count)
      .map((x) => x.w);

    const canChoose = all.length >= 4;
    const questions = weighted.map((w, i) => {
      let type: QType = b.types[i % b.types.length];
      if ((type === 'choice' || type === 'reverse') && !canChoose) type = 'typing';
      const others = shuffle(all.filter((x) => String(x._id) !== String(w._id)));
      if (type === 'choice') {
        const distract = others.filter((o) => o.translation !== w.translation).slice(0, 3).map((o) => o.translation);
        return { type, word: w._id, prompt: w.text, options: shuffle([w.translation, ...distract]), speak: w.text, answer: w.translation };
      }
      if (type === 'reverse') {
        const distract = others.filter((o) => o.text !== w.text).slice(0, 3).map((o) => o.text);
        return { type, word: w._id, prompt: w.translation, options: shuffle([w.text, ...distract]), answer: w.text };
      }
      if (type === 'typing') return { type, word: w._id, prompt: w.translation, options: [], answer: w.text };
      return { type, word: w._id, prompt: '', options: [], speak: w.text, answer: w.text };
    });

    const test = await Test.create({ user: req.user._id, language, questions, total: questions.length });
    res.status(201).json({
      testId: String(test._id),
      language,
      questions: questions.map((q, index) => ({ index, type: q.type, prompt: q.prompt, options: q.options, speak: q.speak })),
    });
  })
);

router.post(
  '/:id/submit',
  asyncHandler(async (req, res) => {
    const b = z.object({ answers: z.array(z.string().max(300).nullable()).max(50) }).parse(req.body);
    const test = await Test.findOne({ _id: objectId(req.params.id), user: req.user._id });
    if (!test) throw new HttpError(404, 'Тест не найден');
    if (test.completedAt) throw new HttpError(409, 'Тест уже завершён');

    let correct = 0;
    const results = test.questions.map((q, index) => {
      const given = b.answers[index] ?? '';
      const ok =
        q.type === 'choice' || q.type === 'reverse'
          ? given === q.answer
          : normalize(given, false) === normalize(q.answer, false) && given.trim() !== '';
      if (ok) correct++;
      return { index, wordId: String(q.word), type: q.type, prompt: q.prompt || q.speak || '', correct: ok, userAnswer: given, correctAnswer: q.answer };
    });

    test.correct = correct;
    test.completedAt = new Date();
    await test.save();

    const ops = results.map((r) => ({
      updateOne: {
        filter: { _id: objectId(r.wordId), user: req.user._id },
        update: r.correct
          ? { $inc: { 'stats.correct': 1 } }
          : { $inc: { 'stats.wrong': 1 }, $set: { 'srs.dueAt': new Date() } },
      },
    }));
    if (ops.length) await Word.bulkWrite(ops as never);
    await bump(req.user, 'tests');
    const SKILL: Record<string, [Skill, number]> = { choice: ['recognition', 1], reverse: ['recall', 0.5], typing: ['recall', 1], listening: ['recognition', 1] };
    for (const r of results) if (r.correct) await addSkill(req.user._id, r.wordId, SKILL[r.type][0], SKILL[r.type][1]);

    res.json({ correct, total: results.length, percent: results.length ? Math.round((correct / results.length) * 100) : 0, results });
  })
);

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const items = await Test.find({ user: req.user._id, completedAt: { $ne: null } })
      .sort({ createdAt: -1 })
      .limit(20)
      .select('language correct total createdAt');
    res.json({ items });
  })
);

export default router;
export type { IWord };
