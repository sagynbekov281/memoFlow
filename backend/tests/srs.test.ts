import test from 'node:test';
import assert from 'node:assert/strict';
import { applyReview, initialSrs, statusOf } from '../src/lib/srs';

test('новая карточка → good даёт интервал 1 день', () => {
  const now = new Date('2026-01-01T10:00:00Z');
  const s = applyReview(initialSrs(now), 'good', now);
  assert.equal(s.interval, 1);
  assert.equal(s.repetitions, 1);
  assert.equal(statusOf(s), 'learning');
});

test('again сбрасывает прогресс и возвращает карточку через 10 минут', () => {
  const now = new Date('2026-01-01T10:00:00Z');
  let s = applyReview(initialSrs(now), 'good', now);
  s = applyReview(s, 'good', now);
  s = applyReview(s, 'again', now);
  assert.equal(s.repetitions, 0);
  assert.equal(s.lapses, 1);
  assert.equal(s.dueAt.getTime() - now.getTime(), 10 * 60 * 1000);
});

test('интервалы растут, слово становится выученным', () => {
  const now = new Date('2026-01-01T10:00:00Z');
  let s = initialSrs(now);
  for (let i = 0; i < 6; i++) s = applyReview(s, 'easy', now);
  assert.ok(s.interval >= 21);
  assert.equal(statusOf(s), 'learned');
});

import { adjustRating } from '../src/lib/srs';

test('умное повторение: скорость ответа меняет оценку', () => {
  assert.equal(adjustRating('good', 1500), 'easy');
  assert.equal(adjustRating('easy', 15000), 'good');
  assert.equal(adjustRating('good', 15000), 'hard');
  assert.equal(adjustRating('good', 4000), 'good');
  assert.equal(adjustRating('again', 100), 'again');
  assert.equal(adjustRating('good', undefined), 'good');
});
