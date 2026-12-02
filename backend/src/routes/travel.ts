import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { travelStart, travelTurn } from '../lib/ai';
import { useAi } from '../lib/quota';
import { bump } from '../lib/activity';

const router = Router();

export const SCENARIOS = [
  { id: 'airport', emoji: '✈️', title: 'Аэропорт', description: 'регистрация на рейс, багаж, паспортный контроль' },
  { id: 'hotel', emoji: '🏨', title: 'Отель', description: 'заселение, вопросы о номере, завтрак и выселение' },
  { id: 'tour', emoji: '🗺️', title: 'Экскурсия', description: 'покупка билетов, вопросы гиду, расписание и цены' },
  { id: 'restaurant', emoji: '🍽️', title: 'Ресторан', description: 'заказ столика, выбор блюд, аллергии, счёт' },
  { id: 'taxi', emoji: '🚕', title: 'Такси и транспорт', description: 'поездка в такси, билеты на метро и автобус' },
  { id: 'shop', emoji: '🛍️', title: 'Магазин', description: 'покупка одежды и сувениров, размеры, оплата и возврат' },
  { id: 'directions', emoji: '🧭', title: 'Дорога и ориентирование', description: 'спросить дорогу, понять объяснение, найти нужное место' },
  { id: 'pharmacy', emoji: '💊', title: 'Аптека и врач', description: 'описать самочувствие, попросить лекарство' },
  { id: 'cafe', emoji: '☕', title: 'Кафе', description: 'заказ напитков и десертов, разговор с барista' },
  { id: 'emergency', emoji: '🆘', title: 'Экстренная ситуация', description: 'потерял вещи или документы, нужна помощь' },
];

const scenarioOf = (id: string) => {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new HttpError(400, 'Неизвестный сценарий');
  return s;
};

const level = z.enum(['A1', 'A2', 'B1', 'B2']).default('A2');

router.get('/scenarios', (_req, res) => {
  res.json({ items: SCENARIOS });
});

router.post(
  '/start',
  asyncHandler(async (req, res) => {
    const b = z.object({ language: z.enum(LANGUAGE_CODES).optional(), scenario: z.string(), level }).parse(req.body);
    const language = b.language ?? req.user.activeLanguage;
    const sc = scenarioOf(b.scenario);
    const r = await useAi(req.user, () => travelStart(language, sc, b.level));
    res.json({ language, scenario: sc, ...r });
  })
);

router.post(
  '/turn',
  asyncHandler(async (req, res) => {
    const b = z
      .object({
        language: z.enum(LANGUAGE_CODES),
        scenario: z.string(),
        level,
        partner: z.string().max(100).optional(),
        messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(500) })).min(1).max(40),
      })
      .parse(req.body);
    if (b.messages[b.messages.length - 1].role !== 'user') throw new HttpError(400, 'Последняя реплика должна быть от ученика');
    const sc = scenarioOf(b.scenario);
    const r = await useAi(req.user, () => travelTurn(b.language, sc, b.level, b.partner ?? '', b.messages));
    if (r.done) await bump(req.user, 'sentences');
    res.json(r);
  })
);

export default router;
