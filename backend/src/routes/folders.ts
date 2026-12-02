import { Router } from 'express';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import { asyncHandler, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { Folder } from '../models/Folder';
import { Word } from '../models/Word';
import { User } from '../models/User';

const router = Router();
const body = z.object({
  name: z.string().trim().min(1).max(60),
  emoji: z.string().max(8).optional(),
  language: z.enum(LANGUAGE_CODES).nullable().optional(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const folders = await Folder.find({ user: req.user._id }).sort({ name: 1 });
    const counts = await Word.aggregate([{ $match: { user: req.user._id, folder: { $ne: null } } }, { $group: { _id: '$folder', n: { $sum: 1 } } }]);
    const map = new Map(counts.map((c) => [String(c._id), c.n as number]));
    res.json({ items: folders.map((f) => ({ ...f.toJSON(), wordCount: map.get(String(f._id)) ?? 0 })) });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = body.parse(req.body);
    const f = await Folder.create({ ...b, user: req.user._id });
    res.status(201).json({ folder: { ...f.toJSON(), wordCount: 0 } });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const b = body.partial().parse(req.body);
    const f = await Folder.findOneAndUpdate({ _id: objectId(req.params.id), user: req.user._id }, b, { new: true });
    if (!f) throw new HttpError(404, 'Папка не найдена');
    res.json({ folder: f });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = objectId(req.params.id);
    const f = await Folder.findOneAndDelete({ _id: id, user: req.user._id });
    if (!f) throw new HttpError(404, 'Папка не найдена');
    await Word.updateMany({ user: req.user._id, folder: id }, { folder: null });
    res.json({ ok: true });
  })
);

// ---------- Семейный словарь: общий доступ к папке по коду ----------
const makeCode = () => randomBytes(5).toString('hex').toUpperCase().slice(0, 8);

router.post(
  '/:id/share',
  asyncHandler(async (req, res) => {
    const f = await Folder.findOne({ _id: objectId(req.params.id), user: req.user._id });
    if (!f) throw new HttpError(404, 'Папка не найдена');
    if (!f.shareCode) {
      f.shareCode = makeCode();
      await f.save();
    }
    res.json({ code: f.shareCode });
  })
);

router.delete(
  '/:id/share',
  asyncHandler(async (req, res) => {
    const f = await Folder.findOneAndUpdate({ _id: objectId(req.params.id), user: req.user._id }, { shareCode: null });
    if (!f) throw new HttpError(404, 'Папка не найдена');
    res.json({ ok: true });
  })
);

const codeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/, 'Код состоит из 8 символов');

router.get(
  '/shared/:code',
  asyncHandler(async (req, res) => {
    const code = codeSchema.parse(req.params.code);
    const f = await Folder.findOne({ shareCode: code });
    if (!f) throw new HttpError(404, 'Папка с таким кодом не найдена');
    const owner = await User.findById(f.user).select('name');
    const wordCount = await Word.countDocuments({ user: f.user, folder: f._id });
    res.json({ name: f.name, emoji: f.emoji, language: f.language, owner: owner?.name ?? '', wordCount });
  })
);

router.post(
  '/join',
  asyncHandler(async (req, res) => {
    const { code } = z.object({ code: codeSchema }).parse(req.body);
    const src = await Folder.findOne({ shareCode: code });
    if (!src) throw new HttpError(404, 'Папка с таким кодом не найдена');
    if (String(src.user) === String(req.user._id)) throw new HttpError(400, 'Это ваша собственная папка');
    const owner = await User.findById(src.user).select('name');

    // копия коллекции: слова переносятся вместе с переводом и объяснениями, прогресс обучения начинается с нуля
    let name = src.name;
    if (await Folder.exists({ user: req.user._id, name })) name = `${src.name} (${owner?.name ?? 'друг'})`.slice(0, 60);
    const folder = await Folder.create({ user: req.user._id, name, emoji: src.emoji, language: src.language });

    const words = await Word.find({ user: src.user, folder: src._id }).limit(500);
    let added = 0;
    let moved = 0;
    for (const w of words) {
      const exists = await Word.findOne({ user: req.user._id, language: w.language, textKey: w.textKey });
      if (exists) {
        if (!exists.folder) {
          exists.folder = folder._id as never;
          await exists.save();
          moved++;
        }
        continue;
      }
      await Word.create({
        user: req.user._id, language: w.language, text: w.text, textKey: w.textKey, folder: folder._id,
        translation: w.translation, meaning: w.meaning, partOfSpeech: w.partOfSpeech, transcription: w.transcription,
        grammar: w.grammar, usage: w.usage, examples: w.examples, synonyms: w.synonyms, tags: w.tags, analyzed: w.analyzed,
      });
      added++;
    }
    res.status(201).json({ folder: { ...folder.toJSON(), wordCount: added + moved }, added, skipped: words.length - added - moved });
  })
);

export default router;
