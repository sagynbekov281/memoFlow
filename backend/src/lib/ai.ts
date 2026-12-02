import { GoogleGenAI, type Content, type Part } from '@google/genai';
import { z } from 'zod';
import { config } from '../config';
import { HttpError } from './http';
import { getLanguage } from './languages';
import { retryGemini } from './geminiRetry';

let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  if (!config.GEMINI_API_KEY) throw new HttpError(503, 'AI не настроен на сервере (GEMINI_API_KEY)', 'AI_DISABLED');
  client ??= new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
  return client;
}

export const aiConfigured = () => Boolean(config.GEMINI_API_KEY);

const lang = (code: string) => {
  const l = getLanguage(code);
  return `${l.name} (${l.native}, код ${l.code})`;
};

const SYSTEM_JSON =
  'Ты точный и дружелюбный преподаватель иностранных языков для русскоязычного ученика. ' +
  'Все объяснения, переводы и комментарии пиши по-русски. Примеры на изучаемом языке сопровождай русским переводом. ' +
  'Отвечай СТРОГО одним валидным JSON-объектом без markdown, без пояснений до или после.';

type AiMessage = { role: 'user' | 'assistant'; content: string | Part[] };

function providerStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  return typeof error.status === 'number' ? error.status : undefined;
}

async function complete(system: string, messages: AiMessage[], maxTokens: number, jsonOutput = false): Promise<string> {
  try {
    const contents: Content[] = messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: typeof message.content === 'string' ? [{ text: message.content }] : message.content,
    }));
    const request = {
      model: config.GEMINI_MODEL,
      contents,
      config: {
        systemInstruction: system,
        maxOutputTokens: maxTokens,
        ...(jsonOutput ? { responseMimeType: 'application/json' } : {}),
      },
    };
    const res = await retryGemini(() => getClient().models.generateContent(request));
    const text = res.text?.trim();
    if (!text) throw new HttpError(502, 'Gemini вернул пустой ответ. Попробуйте ещё раз.', 'AI_EMPTY_RESPONSE');
    return text;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const status = providerStatus(e);
    console.error('Gemini error', { status, message: e instanceof Error ? e.message : String(e) });
    if (status === 401 || status === 403) {
      throw new HttpError(503, 'Ключ Gemini недействителен или не имеет доступа. Проверьте GEMINI_API_KEY.', 'GEMINI_AUTH');
    }
    if (status === 429) {
      throw new HttpError(429, 'Достигнут лимит Gemini. Попробуйте позже.', 'GEMINI_RATE_LIMIT');
    }
    if (status === 503) {
      throw new HttpError(503, 'Gemini временно перегружен. Подождите немного и попробуйте снова.', 'GEMINI_UNAVAILABLE');
    }
    throw new HttpError(502, 'AI временно недоступен. Попробуйте ещё раз.', 'AI_FAILED');
  }
}

function extractJson(raw: string): unknown {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('no json');
  return JSON.parse(raw.slice(start, end + 1));
}

async function askJson<S extends z.ZodTypeAny>(schema: S, prompt: string | Part[], maxTokens = 1500): Promise<z.infer<S>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await complete(SYSTEM_JSON, [{ role: 'user', content: prompt }], maxTokens, true);
    try {
      return schema.parse(extractJson(raw));
    } catch (e) {
      lastErr = e;
    }
  }
  console.error('AI JSON parse failed', lastErr);
  throw new HttpError(502, 'AI вернул некорректный ответ. Попробуйте ещё раз.', 'AI_BAD_JSON');
}

const str = z.preprocess((v) => (v == null ? '' : String(v)), z.string());
const strArr = z.preprocess((v) => (Array.isArray(v) ? v.map(String) : []), z.array(z.string()));
const examples = z.preprocess(
  (v) => (Array.isArray(v) ? v : []),
  z.array(z.object({ text: str, translation: str }))
);

export const analysisSchema = z.object({
  isCorrect: z.preprocess((v) => v === true, z.boolean()),
  correctedText: str,
  issueNote: str,
  translation: str,
  meaning: str,
  partOfSpeech: str,
  transcription: str,
  grammar: str,
  usage: str,
  examples,
  synonyms: strArr,
});
export type Analysis = z.infer<typeof analysisSchema>;

export function analyzeWord(text: string, language: string): Promise<Analysis> {
  return askJson(
    analysisSchema,
    `Изучаемый язык: ${lang(language)}.
Ученик ввёл слово или короткую фразу: "${text}"

Задачи:
1. Проверь написание. Если ввод — корректное слово/фраза изучаемого языка, isCorrect=true и correctedText равен вводу.
   Если есть ошибка — isCorrect=false, correctedText = правильная форма, issueNote = короткое объяснение ошибки по-русски.
   Если ввод написан не на изучаемом языке (например, по-русски) — isCorrect=false, correctedText = наиболее вероятный перевод на изучаемый язык, issueNote объясняет это.
2. Всё остальное описывай для correctedText.

Верни JSON такого вида:
{
  "isCorrect": true,
  "correctedText": "...",
  "issueNote": "" ,
  "translation": "перевод на русский (1-3 варианта через запятую)",
  "meaning": "краткое значение и пояснение по-русски, 1-2 предложения",
  "partOfSpeech": "часть речи по-русски",
  "transcription": "транскрипция (IPA) или романизация: пиньинь для китайского, ромадзи для японского, романизация для корейского, хинди и арабского",
  "grammar": "грамматика слова по-русски: род, число, формы, спряжение, падежи, степени сравнения, управление, правила — что важно именно для этого слова",
  "usage": "где и как употребляется: стиль (разговорное/нейтральное/формальное), типичные контексты и сочетания, по-русски",
  "examples": [{"text": "пример на изучаемом языке", "translation": "перевод на русский"}],
  "synonyms": ["синонимы на изучаемом языке"]
}
Дай ровно 3 примера, от простого к более сложному.`,
    1800
  );
}

export async function moreExamples(text: string, language: string, existing: string[]) {
  const schema = z.object({ examples });
  const r = await askJson(
    schema,
    `Изучаемый язык: ${lang(language)}. Слово/фраза: "${text}".
Придумай 3 НОВЫХ примера употребления (разные ситуации), не повторяя эти: ${JSON.stringify(existing.slice(0, 10))}.
JSON: {"examples":[{"text":"...","translation":"перевод на русский"}]}`,
    900
  );
  return r.examples;
}

const sentenceSchema = z.object({
  isCorrect: z.preprocess((v) => v === true, z.boolean()),
  score: z.preprocess((v) => Math.max(0, Math.min(100, Number(v) || 0)), z.number()),
  corrected: str,
  explanation: str,
  usedWords: z.preprocess(
    (v) => (Array.isArray(v) ? v : []),
    z.array(z.object({ word: str, used: z.preprocess((v) => v === true, z.boolean()) }))
  ),
  alternatives: strArr,
});

export function checkSentence(language: string, words: string[], sentence: string) {
  return askJson(
    sentenceSchema,
    `Изучаемый язык: ${lang(language)}.
Задание: составить предложение, используя слова: ${JSON.stringify(words)}.
Предложение ученика: "${sentence}"

Оцени: грамматику, орфографию, естественность, использованы ли все слова (в любой грамматической форме).
JSON:
{
  "isCorrect": true/false (нет ошибок),
  "score": 0-100,
  "corrected": "исправленный вариант (если ошибок нет — то же предложение)",
  "explanation": "что не так и почему, по-русски; если всё верно — короткая похвала и совет, как звучать естественнее",
  "usedWords": [{"word":"...","used":true}],
  "alternatives": ["1-2 других естественных способа сказать то же"]
}`,
    1200
  );
}

const diarySchema = z.object({
  correctedText: str,
  comment: str,
  level: str,
  corrections: z.preprocess(
    (v) => (Array.isArray(v) ? v : []),
    z.array(z.object({ original: str, corrected: str, explanation: str }))
  ),
});

export function checkDiary(language: string, text: string) {
  return askJson(
    diarySchema,
    `Изучаемый язык: ${lang(language)}.
Ученик написал текст в языковом дневнике:
"""
${text}
"""
Проверь текст. Исправь ошибки, сохрани смысл и стиль автора.
JSON:
{
  "correctedText": "полностью исправленный текст",
  "comment": "общий комментарий по-русски: что получилось хорошо, на что обратить внимание (2-4 предложения)",
  "level": "оценка уровня текста по шкале CEFR: A1, A2, B1, B2, C1 или C2",
  "corrections": [{"original": "фрагмент с ошибкой", "corrected": "как правильно", "explanation": "объяснение правила по-русски"}]
}
Если ошибок нет, corrections — пустой массив. Не больше 12 исправлений, самых важных.`,
    2500
  );
}

const dictationSchema = z.object({ text: str, translation: str });

export function generateDictation(language: string, level: string, words: string[]) {
  return askJson(
    dictationSchema,
    `Изучаемый язык: ${lang(language)}. Уровень ученика: ${level}.
Придумай одно естественное предложение (6-14 слов) для диктанта.${
      words.length ? ` По возможности используй слова из словаря ученика: ${JSON.stringify(words)}.` : ''
    }
JSON: {"text":"предложение на изучаемом языке","translation":"перевод на русский"}`,
    400
  );
}

export async function pronunciationTips(language: string, expected: string, heard: string, problems: string[]) {
  const schema = z.object({ tips: str });
  try {
    const r = await askJson(
      schema,
      `Изучаемый язык: ${lang(language)}. Ученик должен был произнести: "${expected}", а распознано: "${heard}".
Проблемные слова: ${JSON.stringify(problems)}.
Дай 1-3 коротких практических совета по-русски, как исправить произношение этих слов (звуки, ударение, артикуляция). Без воды.
JSON: {"tips":"..."}`,
      500
    );
    return r.tips;
  } catch {
    return '';
  }
}

export async function chat(
  language: string,
  messages: { role: 'user' | 'assistant'; content: string }[],
  word?: { text: string; translation: string; grammar: string; meaning: string } | null
) {
  const system =
    `Ты — дружелюбный репетитор по изучаемому языку: ${lang(language)}. Ученик — русскоговорящий.` +
    ' Объясняй по-русски, примеры давай на изучаемом языке с переводом. Отвечай кратко и по делу, структурируй ответ.' +
    ' Если ученик просит исправить текст — покажи исправление и объясни правило.' +
    (word
      ? ` Контекст: ученик изучает слово "${word.text}" (${word.translation}). Значение: ${word.meaning}. Грамматика: ${word.grammar}.`
      : '');
  // Gemini chat history must start with a user message and alternate roles.
  const cleaned: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of messages.slice(-14)) {
    const last = cleaned[cleaned.length - 1];
    if (last && last.role === m.role) last.content += `\n${m.content}`;
    else cleaned.push({ role: m.role, content: m.content });
  }
  while (cleaned.length && cleaned[0].role !== 'user') cleaned.shift();
  if (!cleaned.length) throw new HttpError(400, 'Пустое сообщение');
  return complete(system, cleaned, 1200);
}

// ---------- Умный поиск ----------
const searchSchema = z.object({
  matchIds: strArr,
  suggestions: z.preprocess(
    (v) => (Array.isArray(v) ? v : []),
    z.array(z.object({ text: str, translation: str, note: str }))
  ),
});

export function smartSearch(language: string, query: string, words: { id: string; text: string; translation: string }[]) {
  const list = words.map((w) => `${w.id}|${w.text}|${w.translation}`).join('\n');
  return askJson(
    searchSchema,
    `Изучаемый язык: ${lang(language)}. Ученик ищет по смыслу: "${query}".
Словарь ученика (формат id|слово|перевод):
${list || '(пусто)'}

1. Выбери из словаря до 8 слов и выражений, подходящих по смыслу запросу (синонимы, связанные понятия, нужные фразы). Верни их id в порядке убывания релевантности. Не придумывай id.
2. Предложи до 4 НОВЫХ полезных слов или выражений на изучаемом языке, которые передают смысл запроса и которых нет в словаре.
JSON: {"matchIds":["id"],"suggestions":[{"text":"на изучаемом языке","translation":"по-русски","note":"когда использовать, коротко по-русски"}]}`,
    1200
  );
}

// ---------- Персональные истории ----------
const storySchema = z.object({ title: str, text: str, translation: str });

export function generateStory(language: string, level: string, words: string[], topic: string, long: boolean) {
  return askJson(
    storySchema,
    `Изучаемый язык: ${lang(language)}. Уровень ученика: ${level} (CEFR).
Напиши небольшой связный рассказ${topic ? ` на тему: "${topic}"` : ''}, в котором естественно использованы ВСЕ эти слова (в любой грамматической форме): ${JSON.stringify(words)}.
Длина: ${long ? '200-280' : '100-160'} слов. Простые конструкции, подходящие уровню ${level}, интересный сюжет, короткие абзацы.
JSON: {"title":"название на изучаемом языке","text":"рассказ на изучаемом языке","translation":"полный перевод рассказа на русский"}`,
    3000
  );
}

// ---------- Режим путешественника ----------
const phrase = z.object({ text: str, translation: str });
const phrases = z.preprocess((v) => (Array.isArray(v) ? v : []), z.array(phrase));

const travelStartSchema = z.object({
  situation: str,
  partner: str,
  opening: z.preprocess((v) => v ?? {}, phrase),
  keyPhrases: phrases,
});

export function travelStart(language: string, scenario: { title: string; description: string }, level: string) {
  return askJson(
    travelStartSchema,
    `Изучаемый язык: ${lang(language)}. Уровень: ${level}. Ролевая игра для путешественника.
Сценарий: ${scenario.title} — ${scenario.description}.
Ученик играет себя (путешественника), ты играешь собеседника (сотрудник, водитель, гид и т.п.).
JSON:
{
  "situation": "описание ситуации и цели ученика по-русски, 1-2 предложения",
  "partner": "кого ты играешь, по-русски, 2-4 слова",
  "opening": {"text": "первая реплика собеседника на изучаемом языке", "translation": "перевод"},
  "keyPhrases": [{"text": "полезная фраза", "translation": "перевод"}]
}
В keyPhrases дай 6 самых нужных фраз для этой ситуации.`,
    1500
  );
}

const travelTurnSchema = z.object({
  feedback: z.preprocess(
    (v) => v ?? {},
    z.object({ ok: z.preprocess((x) => x !== false, z.boolean()), correction: str, explanation: str })
  ),
  reply: z.preprocess((v) => v ?? {}, phrase),
  hints: phrases,
  done: z.preprocess((v) => v === true, z.boolean()),
});

export function travelTurn(
  language: string,
  scenario: { title: string; description: string },
  level: string,
  partner: string,
  dialog: { role: 'user' | 'assistant'; content: string }[]
) {
  const transcript = dialog.map((m) => `${m.role === 'user' ? 'Ученик' : 'Собеседник'}: ${m.content}`).join('\n');
  return askJson(
    travelTurnSchema,
    `Изучаемый язык: ${lang(language)}. Уровень: ${level}. Ролевая игра: ${scenario.title} — ${scenario.description}. Ты играешь: ${partner || 'собеседника'}.
Диалог:
${transcript}

Последняя реплика ученика — последняя строка "Ученик". Оцени её и продолжи диалог в роли собеседника.
JSON:
{
  "feedback": {"ok": true/false (реплика грамматически верна и уместна), "correction": "исправленная реплика ученика, если были ошибки, иначе пустая строка", "explanation": "что исправлено и почему, по-русски, коротко; если всё верно — пустая строка"},
  "reply": {"text": "ответ собеседника на изучаемом языке, 1-2 предложения, подходящие уровню", "translation": "перевод на русский"},
  "hints": [{"text": "вариант ответа ученика", "translation": "перевод"}],
  "done": true/false (цель ситуации достигнута и диалог можно завершать)
}
В hints дай 2 разных варианта того, что ученик может ответить дальше.`,
    1200
  );
}

// ---------- Импорт учебных материалов ----------
const vocabSchema = z.object({
  words: z.preprocess(
    (v) => (Array.isArray(v) ? v : []),
    z.array(z.object({ text: str, translation: str, partOfSpeech: str }))
  ),
});

export type MaterialInput =
  | { kind: 'text'; text: string }
  | { kind: 'pdf'; base64: string }
  | { kind: 'image'; base64: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' };

export function extractVocabulary(language: string, input: MaterialInput, max: number) {
  const task = `Изучаемый язык: ${lang(language)}.
Из учебного материала выбери до ${max} самых полезных для изучения слов и выражений на изучаемом языке.
Правила: приводи слова к словарной форме (инфинитив, единственное число), устойчивые выражения оставляй целиком, не включай имена собственные, числа и слишком простые слова. Не повторяйся.
JSON: {"words":[{"text":"слово или выражение на изучаемом языке","translation":"перевод на русский","partOfSpeech":"часть речи по-русски"}]}`;
  const parts: Part[] =
    input.kind === 'text'
      ? [{ text: `${task}\n\nМатериал:\n"""\n${input.text}\n"""` }]
      : input.kind === 'pdf'
        ? [{ inlineData: { mimeType: 'application/pdf', data: input.base64 } }, { text: task }]
        : [{ inlineData: { mimeType: input.mediaType, data: input.base64 } }, { text: task }];
  return askJson(vocabSchema, parts, 4000);
}
