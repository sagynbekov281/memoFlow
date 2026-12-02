import test from 'node:test';
import assert from 'node:assert/strict';
import { retryGemini } from '../src/lib/geminiRetry';

test('повторяет ответ Gemini 503 с нарастающей задержкой', async () => {
  let attempts = 0;
  const delays: number[] = [];

  const result = await retryGemini(
    async () => {
      attempts++;
      if (attempts < 3) throw { status: 503 };
      return 'ok';
    },
    async (ms) => {
      delays.push(ms);
    }
  );

  assert.equal(result, 'ok');
  assert.equal(attempts, 3);
  assert.equal(delays.length, 2);
  assert.ok(delays[0] >= 500 && delays[0] < 625);
  assert.ok(delays[1] >= 1000 && delays[1] < 1250);
});

test('не повторяет ошибки, отличные от перегрузки Gemini', async () => {
  let attempts = 0;
  const error = { status: 429 };

  await assert.rejects(
    retryGemini(async () => {
      attempts++;
      throw error;
    }, async () => {}),
    (received) => received === error
  );
  assert.equal(attempts, 1);
});

test('прекращает попытки после пяти ответов 503', async () => {
  let attempts = 0;
  const error = { status: 503 };

  await assert.rejects(
    retryGemini(async () => {
      attempts++;
      throw error;
    }, async () => {}),
    (received) => received === error
  );
  assert.equal(attempts, 5);
});
