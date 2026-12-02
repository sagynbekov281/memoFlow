import { Router } from 'express';
import mongoose from 'mongoose';
import { LANGUAGES } from '../lib/languages';
import { aiConfigured } from '../lib/ai';
import { sttConfigured } from '../lib/stt';
import { requireAuth } from '../middleware/auth';
import auth from './auth';
import folders from './folders';
import words from './words';
import study from './study';
import tests from './tests';
import pronunciation from './pronunciation';
import stats from './stats';
import assistant from './assistant';
import sentences from './sentences';
import dictation from './dictation';
import diary from './diary';
import data from './data';
import stories from './stories';
import travel from './travel';
import materials from './materials';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({ ok: true, db: mongoose.connection.readyState === 1, ai: aiConfigured(), stt: sttConfigured() });
});
router.get('/languages', (_req, res) => {
  res.json({ items: LANGUAGES });
});

router.use('/auth', auth);
router.use('/folders', requireAuth, folders);
router.use('/words', requireAuth, words);
router.use('/study', requireAuth, study);
router.use('/tests', requireAuth, tests);
router.use('/pronunciation', requireAuth, pronunciation);
router.use('/stats', requireAuth, stats);
router.use('/assistant', requireAuth, assistant);
router.use('/sentences', requireAuth, sentences);
router.use('/dictation', requireAuth, dictation);
router.use('/diary', requireAuth, diary);
router.use('/data', requireAuth, data);
router.use('/stories', requireAuth, stories);
router.use('/travel', requireAuth, travel);
router.use('/materials', requireAuth, materials);

export default router;
