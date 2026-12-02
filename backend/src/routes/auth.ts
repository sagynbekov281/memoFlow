import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { asyncHandler, HttpError } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { issueTokens, revokeRefresh, rotateRefresh } from '../lib/tokens';
import { requireAuth } from '../middleware/auth';
import { User, publicUser } from '../models/User';
import { RefreshToken } from '../models/RefreshToken';
import { Word } from '../models/Word';
import { Folder } from '../models/Folder';
import { DailyActivity } from '../models/DailyActivity';
import { PronunciationAttempt } from '../models/PronunciationAttempt';
import { Test } from '../models/Test';
import { DiaryEntry } from '../models/DiaryEntry';

const router = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Слишком много попыток. Подождите немного.' } });

const registerSchema = z.object({
  email: z.string().trim().email('Некорректный email').max(200),
  password: z.string().min(8, 'Пароль минимум 8 символов').max(128),
  name: z.string().trim().min(1, 'Введите имя').max(60),
  learningLanguages: z.array(z.enum(LANGUAGE_CODES)).min(1).max(6).optional(),
  timezone: z.string().max(60).optional(),
});

router.post(
  '/register',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = registerSchema.parse(req.body);
    const exists = await User.exists({ email: body.email.toLowerCase() });
    if (exists) throw new HttpError(409, 'Этот email уже зарегистрирован');
    const langs = body.learningLanguages ?? ['en'];
    const user = await User.create({
      email: body.email,
      name: body.name,
      passwordHash: await bcrypt.hash(body.password, 11),
      learningLanguages: langs,
      activeLanguage: langs[0],
      timezone: body.timezone || 'UTC',
    });
    res.status(201).json({ user: publicUser(user), ...(await issueTokens(String(user._id))) });
  })
);

router.post(
  '/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = z.object({ email: z.string().trim().email(), password: z.string().min(1), timezone: z.string().max(60).optional() }).parse(req.body);
    const user = await User.findOne({ email: body.email.toLowerCase() });
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) throw new HttpError(401, 'Неверный email или пароль');
    if (body.timezone && body.timezone !== user.timezone) {
      user.timezone = body.timezone;
      await user.save();
    }
    res.json({ user: publicUser(user), ...(await issueTokens(String(user._id))) });
  })
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    res.json(await rotateRefresh(refreshToken));
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().optional() }).parse(req.body);
    if (refreshToken) await revokeRefresh(refreshToken);
    res.json({ ok: true });
  })
);

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  learningLanguages: z.array(z.enum(LANGUAGE_CODES)).min(1).max(6).optional(),
  activeLanguage: z.enum(LANGUAGE_CODES).optional(),
  timezone: z.string().max(60).optional(),
  reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время в формате ЧЧ:ММ').nullable().optional(),
  dailyGoal: z
    .object({
      newWords: z.number().int().min(1).max(200),
      reviews: z.number().int().min(1).max(500),
      pronunciation: z.number().int().min(0).max(100),
    })
    .partial()
    .optional(),
});

router.patch(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const b = patchSchema.parse(req.body);
    const u = req.user;
    if (b.name !== undefined) u.name = b.name;
    if (b.timezone !== undefined) u.timezone = b.timezone;
    if (b.reminderTime !== undefined) u.reminderTime = b.reminderTime;
    if (b.learningLanguages) u.learningLanguages = b.learningLanguages;
    if (b.activeLanguage) u.activeLanguage = b.activeLanguage;
    if (!u.learningLanguages.includes(u.activeLanguage)) u.activeLanguage = u.learningLanguages[0];
    if (b.dailyGoal) {
      const g = u.dailyGoal ?? { newWords: 10, reviews: 20, pronunciation: 5 };
      u.dailyGoal = { newWords: b.dailyGoal.newWords ?? g.newWords ?? 10, reviews: b.dailyGoal.reviews ?? g.reviews ?? 20, pronunciation: b.dailyGoal.pronunciation ?? g.pronunciation ?? 5 };
    }
    await u.save();
    res.json({ user: publicUser(u) });
  })
);

router.post(
  '/change-password',
  requireAuth,
  authLimiter,
  asyncHandler(async (req, res) => {
    const b = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(128) }).parse(req.body);
    if (!(await bcrypt.compare(b.currentPassword, req.user.passwordHash))) throw new HttpError(400, 'Текущий пароль неверный');
    req.user.passwordHash = await bcrypt.hash(b.newPassword, 11);
    await req.user.save();
    await RefreshToken.deleteMany({ user: req.user._id });
    res.json({ user: publicUser(req.user), ...(await issueTokens(String(req.user._id))) });
  })
);

router.delete(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { password } = z.object({ password: z.string().min(1) }).parse(req.body);
    if (!(await bcrypt.compare(password, req.user.passwordHash))) throw new HttpError(400, 'Пароль неверный');
    const user = req.user._id;
    await Promise.all([
      Word.deleteMany({ user }),
      Folder.deleteMany({ user }),
      DailyActivity.deleteMany({ user }),
      PronunciationAttempt.deleteMany({ user }),
      Test.deleteMany({ user }),
      DiaryEntry.deleteMany({ user }),
      RefreshToken.deleteMany({ user }),
    ]);
    await User.deleteOne({ _id: user });
    res.json({ ok: true });
  })
);

export default router;
