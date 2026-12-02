import { XMLParser } from 'fast-xml-parser';
import type { Analysis } from './ai';
import { config } from '../config';
import { HttpError } from './http';

type RecordValue = Record<string, unknown>;

const xmlParser = new XMLParser({ trimValues: true });

function asRecord(value: unknown): RecordValue | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as RecordValue) : null;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function valueText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  const record = asRecord(value);
  return record ? valueText(record['#text']) : '';
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function emptyAnalysis(text: string): Analysis {
  return {
    isCorrect: true,
    correctedText: text,
    issueNote: '',
    translation: '',
    meaning: '',
    partOfSpeech: '',
    transcription: '',
    grammar: '',
    usage: '',
    examples: [],
    synonyms: [],
  };
}

export function mapYandexDictionaryResponse(text: string, payload: unknown): Analysis | null {
  const root = asRecord(payload);
  const definitions = asArray(root?.def).map(asRecord).filter((value): value is RecordValue => value !== null);
  if (!definitions.length) return null;

  const translations = definitions.flatMap((definition) =>
    asArray(definition.tr).map(asRecord).filter((value): value is RecordValue => value !== null)
  );
  const examples = translations.flatMap((translation) =>
    asArray(translation.ex).flatMap((rawExample) => {
      const example = asRecord(rawExample);
      if (!example) return [];
      const exampleText = valueText(example.text);
      if (!exampleText) return [];
      const translated = asArray(example.tr)
        .map((rawTranslation) => valueText(asRecord(rawTranslation)?.text))
        .filter(Boolean)
        .join('; ');
      return [{ text: exampleText, translation: translated }];
    })
  );

  const analysis = emptyAnalysis(text);
  analysis.translation = unique(translations.map((translation) => valueText(translation.text))).join('; ');
  analysis.partOfSpeech =
    valueText(translations[0]?.pos) || valueText(definitions[0]?.pos);
  analysis.transcription = unique(definitions.map((definition) => valueText(definition.ts)))[0] ?? '';
  analysis.examples = examples.slice(0, 10);
  analysis.synonyms = unique(
    translations.flatMap((translation) =>
      asArray(translation.syn).map((synonym) => valueText(asRecord(synonym)?.text))
    )
  ).slice(0, 15);
  return analysis;
}

const koreanPartsOfSpeech: Record<string, string> = {
  명사: 'существительное',
  대명사: 'местоимение',
  수사: 'числительное',
  조사: 'частица',
  동사: 'глагол',
  형용사: 'прилагательное',
  관형사: 'определительное слово',
  부사: 'наречие',
  감탄사: 'междометие',
  접사: 'аффикс',
  어미: 'окончание',
};

function parseKoreanXml(xml: string): RecordValue {
  let parsed: unknown;
  try {
    parsed = xmlParser.parse(xml);
  } catch {
    throw new HttpError(502, 'Корейский словарь вернул некорректный ответ.', 'DICTIONARY_BAD_RESPONSE');
  }
  const root = asRecord(parsed);
  const providerError = asRecord(root?.error);
  if (providerError) {
    const code = valueText(providerError.error_code);
    if (code === '020' || code === '021') {
      throw new HttpError(503, 'Ключ корейского словаря недействителен или временно отключён.', 'DICTIONARY_AUTH');
    }
    if (code === '010') {
      throw new HttpError(503, 'Исчерпан дневной лимит корейского словаря.', 'DICTIONARY_RATE_LIMIT');
    }
    throw new HttpError(502, 'Корейский словарь не смог выполнить поиск.', 'DICTIONARY_PROVIDER_ERROR');
  }
  return root ?? {};
}

function channelItems(xml: string): RecordValue[] {
  const channel = asRecord(parseKoreanXml(xml).channel);
  return asArray(channel?.item).map(asRecord).filter((value): value is RecordValue => value !== null);
}

export function mapKoreanDictionaryResponse(wordXml: string, examplesXml: string, text: string): Analysis | null {
  const items = channelItems(wordXml);
  if (!items.length) return null;

  const item =
    items.find((candidate) => valueText(candidate.word).toLocaleLowerCase() === text.toLocaleLowerCase()) ?? items[0];
  const senses = asArray(item.sense).map(asRecord).filter((value): value is RecordValue => value !== null);
  const translations = senses.flatMap((sense) =>
    asArray(sense.translation).map(asRecord).filter((value): value is RecordValue => value !== null)
  );
  const analysis = emptyAnalysis(text);
  analysis.correctedText = valueText(item.word) || text;
  analysis.translation = unique(translations.map((translation) => valueText(translation.trans_word))).join('; ');
  analysis.meaning = unique(translations.map((translation) => valueText(translation.trans_dfn))).join(' ');
  const pos = valueText(item.pos);
  analysis.partOfSpeech = koreanPartsOfSpeech[pos] ?? pos;
  analysis.transcription = valueText(item.pronunciation);

  analysis.examples = channelItems(examplesXml)
    .filter((example) => {
      const headword = valueText(example.word);
      return headword && headword.toLocaleLowerCase() === analysis.correctedText.toLocaleLowerCase();
    })
    .flatMap((example) => {
      const exampleText = valueText(example.example);
      if (!exampleText) return [];
      const translated = asArray(example.translation)
        .map(asRecord)
        .filter((value): value is RecordValue => value !== null)
        .map((translation) => valueText(translation.trans_word) || valueText(translation.trans_dfn))
        .filter(Boolean)
        .join('; ');
      return [{ text: exampleText, translation: translated }];
    })
    .slice(0, 10);

  return analysis;
}

async function fetchDictionary(url: URL, name: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new HttpError(503, `${name} временно недоступен. Попробуйте позже.`, 'DICTIONARY_UNAVAILABLE');
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 402) {
      throw new HttpError(503, `Проверьте API-ключ словаря ${name}.`, 'DICTIONARY_AUTH');
    }
    if (response.status === 403 || response.status === 429) {
      throw new HttpError(503, `Исчерпан лимит запросов словаря ${name}.`, 'DICTIONARY_RATE_LIMIT');
    }
    throw new HttpError(502, `${name} вернул ошибку (${response.status}).`, 'DICTIONARY_PROVIDER_ERROR');
  }
  return response.text();
}

async function lookupYandex(text: string, language: 'en' | 'de'): Promise<Analysis> {
  if (!config.YANDEX_DICTIONARY_API_KEY) {
    throw new HttpError(
      503,
      'Словарь английского и немецкого не настроен: добавьте YANDEX_DICTIONARY_API_KEY в backend/.env.',
      'DICTIONARY_NOT_CONFIGURED'
    );
  }
  const url = new URL('https://dictionary.yandex.net/api/v1/dicservice.json/lookup');
  url.searchParams.set('key', config.YANDEX_DICTIONARY_API_KEY);
  url.searchParams.set('lang', `${language}-ru`);
  url.searchParams.set('text', text);
  url.searchParams.set('ui', 'ru');
  url.searchParams.set('flags', '4');

  const response = await fetchDictionary(url, 'Yandex Dictionary');
  let payload: unknown;
  try {
    payload = JSON.parse(response);
  } catch {
    throw new HttpError(502, 'Yandex Dictionary вернул некорректный ответ.', 'DICTIONARY_BAD_RESPONSE');
  }
  const analysis = mapYandexDictionaryResponse(text, payload);
  if (!analysis) throw new HttpError(404, 'Словарь не нашёл это слово.', 'DICTIONARY_NOT_FOUND');
  return analysis;
}

async function lookupKorean(text: string): Promise<Analysis> {
  const apiKey = config.KOREAN_DICTIONARY_API_KEY;
  if (!apiKey) {
    throw new HttpError(
      503,
      'Корейский словарь не настроен: добавьте KOREAN_DICTIONARY_API_KEY в backend/.env.',
      'DICTIONARY_NOT_CONFIGURED'
    );
  }
  const makeUrl = (part: 'word' | 'exam') => {
    const url = new URL('https://krdict.korean.go.kr/api/search');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('q', text);
    url.searchParams.set('part', part);
    url.searchParams.set('method', part === 'word' ? 'exact' : 'include');
    url.searchParams.set('num', '10');
    url.searchParams.set('translated', 'y');
    url.searchParams.set('trans_lang', '10');
    if (part === 'word') {
      url.searchParams.set('advanced', 'y');
    }
    return url;
  };

  const wordXml = await fetchDictionary(makeUrl('word'), 'Korean Basic Dictionary');
  const exampleXml = await fetchDictionary(makeUrl('exam'), 'Korean Basic Dictionary');
  const analysis = mapKoreanDictionaryResponse(wordXml, exampleXml, text);
  if (!analysis) throw new HttpError(404, 'Корейский словарь не нашёл это слово.', 'DICTIONARY_NOT_FOUND');
  return analysis;
}

export function lookupDictionary(text: string, language: string): Promise<Analysis> {
  if (language === 'en' || language === 'de') return lookupYandex(text, language);
  if (language === 'ko') return lookupKorean(text);
  throw new HttpError(
    501,
    'Пока доступны словари только для английского, немецкого и корейского.',
    'DICTIONARY_LANGUAGE_UNSUPPORTED'
  );
}
