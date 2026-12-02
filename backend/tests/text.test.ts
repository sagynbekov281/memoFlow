import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTexts, normalize, similarity, tokenize } from '../src/lib/text';

test('normalize убирает регистр, пунктуацию и диакритику', () => {
  assert.equal(normalize('  Café, Déjà-vu! '), 'cafe deja vu');
  assert.equal(normalize('Café', false), 'café');
});

test('similarity', () => {
  assert.equal(similarity('house', 'house'), 1);
  assert.ok(similarity('house', 'hous') > 0.7);
  assert.equal(similarity('', ''), 1);
});

test('tokenize: китайский по символам, остальные по словам', () => {
  assert.deepEqual(tokenize('你好，世界', 'zh'), ['你', '好', '世', '界']);
  assert.deepEqual(tokenize('Hello, big world!', 'en'), ['Hello', 'big', 'world']);
});

test('compareTexts: идеальное совпадение', () => {
  const r = compareTexts('She has a beautiful voice', 'she has a beautiful voice.', 'en');
  assert.equal(r.score, 100);
  assert.ok(r.tokens.every((t) => t.status === 'ok'));
});

test('compareTexts: пропущенное и искажённое слово', () => {
  const r = compareTexts('She has a beautiful voice', 'she has beautifull voice', 'en');
  assert.ok(r.score < 100 && r.score > 60);
  assert.ok(r.tokens.some((t) => t.status === 'missing'));
});

test('compareTexts: строгий режим для диктанта', () => {
  const r = compareTexts('Ich habe ein Haus', 'Ich habe ein Hous', 'de', true);
  assert.equal(r.tokens[3].status, 'close');
  assert.ok(r.score < 100);
});
