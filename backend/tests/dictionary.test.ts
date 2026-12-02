import test from 'node:test';
import assert from 'node:assert/strict';
import { mapKoreanDictionaryResponse, mapYandexDictionaryResponse } from '../src/lib/dictionary';

test('maps Yandex translations and example sentences', () => {
  const analysis = mapYandexDictionaryResponse('run', {
    def: [
      {
        text: 'run',
        pos: 'verb',
        ts: 'rʌn',
        tr: [
          {
            text: 'бегать',
            pos: 'глагол',
            syn: [{ text: 'пробегать' }],
            ex: [{ text: 'run fast', tr: [{ text: 'беги быстро' }] }],
          },
        ],
      },
    ],
  });

  assert.equal(analysis?.translation, 'бегать');
  assert.equal(analysis?.partOfSpeech, 'глагол');
  assert.equal(analysis?.transcription, 'rʌn');
  assert.deepEqual(analysis?.examples, [{ text: 'run fast', translation: 'беги быстро' }]);
  assert.deepEqual(analysis?.synonyms, ['пробегать']);
});

test('maps Korean Russian translations and source examples', () => {
  const wordXml = `
    <channel>
      <item>
        <word>사랑</word>
        <pronunciation>사랑</pronunciation>
        <pos>명사</pos>
        <sense>
          <definition>아끼고 소중히 여기는 마음.</definition>
          <translation>
            <trans_lang>러시아어</trans_lang>
            <trans_word>любовь</trans_word>
            <trans_dfn>чувство привязанности.</trans_dfn>
          </translation>
        </sense>
      </item>
    </channel>`;
  const examplesXml = `
    <channel>
      <item>
        <word>사랑</word>
        <example>나는 가족을 사랑한다.</example>
        <translation><trans_word>Я люблю свою семью.</trans_word></translation>
      </item>
    </channel>`;

  const analysis = mapKoreanDictionaryResponse(wordXml, examplesXml, '사랑');

  assert.equal(analysis?.translation, 'любовь');
  assert.equal(analysis?.meaning, 'чувство привязанности.');
  assert.equal(analysis?.partOfSpeech, 'существительное');
  assert.deepEqual(analysis?.examples, [{ text: '나는 가족을 사랑한다.', translation: 'Я люблю свою семью.' }]);
});

test('returns no result for an empty dictionary response', () => {
  assert.equal(mapYandexDictionaryResponse('unknown', { def: [] }), null);
});
