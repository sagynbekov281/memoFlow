import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { checkDiary } from '../lib/ai';
import { useAi } from '../lib/quota';
import { bump } from '../lib/activity';
import { DiaryEntry } from '../models/DiaryEntry';

const router = Router();
const body = z.object({
  language: z.enum(LANGUAGE_CODES),
  title: z.string().trim().max(120).optional(),
  text: z.string().trim().min(1).max(5000),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = z
      .object({ language: z.enum(LANGUAGE_CODES).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) })
      .parse(req.query);
    const filter: Record<string, unknown> = { user: req.user._id };
    if (q.language) filter.language = q.language;
    const [items, total] = await Promise.all([
      DiaryEntry.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
      DiaryEntry.countDocuments(filter),
    ]);
    res.json({ items, total });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = body.parse(req.body);
    const entry = await DiaryEntry.create({ ...b, user: req.user._id });
    await bump(req.user, 'diary');
    res.status(201).json({ entry });
  })
);

async function mine(userId: unknown, id: string) {
  const e = await DiaryEntry.findOne({ _id: objectId(id), user: userId });
  if (!e) throw new HttpError(404, 'Запись не найдена');
  return e;
}

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ entry: await mine(req.user._id, req.params.id) });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const b = body.partial().parse(req.body);
    const e = await mine(req.user._id, req.params.id);
    if (b.text !== undefined && b.text !== e.text) e.check = null; // текст изменился — старая проверка неактуальна
    Object.assign(e, b);
    await e.save();
    res.json({ entry: e });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const r = await DiaryEntry.deleteOne({ _id: objectId(req.params.id), user: req.user._id });
    if (!r.deletedCount) throw new HttpError(404, 'Запись не найдена');
    res.json({ ok: true });
  })
);

router.post(
  '/:id/check',
  asyncHandler(async (req, res) => {
    const e = await mine(req.user._id, req.params.id);
    const r = await useAi(req.user, () => checkDiary(e.language, e.text));
    e.set('check', { ...r, checkedAt: new Date() });
    await e.save();
    res.json({ entry: e });
  })
);

export default router;
