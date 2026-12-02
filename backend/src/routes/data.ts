import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError, objectId } from '../lib/http';
import { LANGUAGE_CODES } from '../lib/languages';
import { Word, makeTextKey } from '../models/Word';
import { Folder } from '../models/Folder';
import { DiaryEntry } from '../models/DiaryEntry';
import { Story } from '../models/Story';
import { Test } from '../models/Test';
import { DailyActivity } from '../models/DailyActivity';

const router = Router();

const CSV_COLS = ['text', 'translation', 'language', 'meaning', 'partOfSpeech', 'transcription', 'grammar', 'usage', 'notes', 'tags'] as const;

const csvCell = (v: unknown) => {
  const s = Array.isArray(v) ? v.join(';') : String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === ';' || c === '\t') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

router.get(
  '/export',
  asyncHandler(async (req, res) => {
    const q = z
      .object({
        format: z.enum(['json', 'csv']).default('json'),
        language: z.enum(LANGUAGE_CODES).optional(),
        scope: z.enum(['words', 'all']).default('words'),
      })
      .parse(req.query);
    if (q.scope === 'all' && q.format !== 'json') throw new HttpError(400, 'Полный экспорт доступен только в JSON');
    const filter: Record<string, unknown> = { user: req.user._id };
    if (q.language) filter.language = q.language;
    const words = await Word.find(filter).sort({ createdAt: 1 }).limit(10000);
    if (q.format === 'csv') {
      const lines = [CSV_COLS.join(',')];
      for (const w of words) lines.push(CSV_COLS.map((c) => csvCell((w as unknown as Record<string, unknown>)[c])).join(','));
      res.type('text/csv; charset=utf-8').send(lines.join('\n'));
      return;
    }
    if (q.scope === 'all') {
      const userId = req.user._id;
      const [folders, diary, stories, tests, activity] = await Promise.all([
        Folder.find({ user: userId }).sort({ createdAt: 1 }).limit(10000),
        DiaryEntry.find({ user: userId }).sort({ createdAt: 1 }).limit(10000),
        Story.find({ user: userId }).sort({ createdAt: 1 }).limit(10000),
        Test.find({ user: userId }).sort({ createdAt: 1 }).limit(10000),
        DailyActivity.find({ user: userId }).sort({ date: 1 }).limit(10000),
      ]);
      const folderNames = new Map(folders.map((folder) => [String(folder._id), folder.name]));
      res.json({
        format: 'language-notebook-server-export',
        version: 1,
        exportedAt: new Date().toISOString(),
        profile: {
          name: req.user.name,
          nativeLanguage: req.user.nativeLanguage,
          learningLanguages: req.user.learningLanguages,
          activeLanguage: req.user.activeLanguage,
          dailyGoal: req.user.dailyGoal,
        },
        words: words.map((w) => ({
          id: String(w._id),
          text: w.text,
          language: w.language,
          translation: w.translation,
          meaning: w.meaning,
          partOfSpeech: w.partOfSpeech,
          transcription: w.transcription,
          grammar: w.grammar,
          usage: w.usage,
          examples: w.examples,
          synonyms: w.synonyms,
          notes: w.notes,
          tags: w.tags,
          folder: w.folder ? String(w.folder) : null,
          folderName: w.folder ? folderNames.get(String(w.folder)) ?? '' : '',
          analyzed: w.analyzed,
          status: w.status,
          srs: w.srs,
          stats: w.stats,
          createdAt: (w as unknown as { createdAt?: Date }).createdAt,
        })),
        folders: folders.map((f) => ({
          id: String(f._id),
          name: f.name,
          emoji: f.emoji,
          language: f.language,
          createdAt: (f as unknown as { createdAt?: Date }).createdAt,
        })),
        diary: diary.map((entry) => ({
          id: String(entry._id),
          title: entry.title,
          text: entry.text,
          language: entry.language,
          check: entry.check,
          createdAt: (entry as unknown as { createdAt?: Date }).createdAt,
          updatedAt: (entry as unknown as { updatedAt?: Date }).updatedAt,
        })),
        stories: stories.map((story) => ({
          id: String(story._id),
          title: story.title,
          text: story.text,
          translation: story.translation,
          language: story.language,
          createdAt: (story as unknown as { createdAt?: Date }).createdAt,
        })),
        tests: tests.map((test) => ({
          id: String(test._id),
          language: test.language,
          questions: test.questions.map((question) => ({
            ...question.toObject(),
            word: String(question.word),
          })),
          correct: test.correct,
          total: test.total,
          completedAt: test.completedAt,
          createdAt: (test as unknown as { createdAt?: Date }).createdAt,
        })),
        activity: activity.map(({ user: _user, ...day }) => day),
      });
      return;
    }
    res.json({
      exportedAt: new Date().toISOString(),
      words: words.map((w) => ({
        text: w.text, language: w.language, translation: w.translation, meaning: w.meaning, partOfSpeech: w.partOfSpeech,
        transcription: w.transcription, grammar: w.grammar, usage: w.usage, examples: w.examples, synonyms: w.synonyms,
        notes: w.notes, tags: w.tags,
      })),
    });
  })
);

const importWord = z.object({
  text: z.string().trim().min(1).max(300),
  language: z.string().optional(),
  translation: z.string().max(500).optional(),
  meaning: z.string().max(1500).optional(),
  partOfSpeech: z.string().max(100).optional(),
  transcription: z.string().max(200).optional(),
  grammar: z.string().max(3000).optional(),
  usage: z.string().max(2000).optional(),
  notes: z.string().max(2000).optional(),
  tags: z.union([z.array(z.string()), z.string()]).optional(),
  examples: z.array(z.object({ text: z.string(), translation: z.string() })).optional(),
  synonyms: z.array(z.string()).optional(),
});

router.post(
  '/import',
  asyncHandler(async (req, res) => {
    const b = z
      .object({
        format: z.enum(['json', 'csv']),
        content: z.string().min(1).max(5_000_000),
        language: z.enum(LANGUAGE_CODES).optional(),
        folderId: z.string().optional(),
      })
      .parse(req.body);
    const fallbackLang = b.language ?? req.user.activeLanguage;
    const folder = b.folderId ? objectId(b.folderId) : null;
    if (folder && !(await Folder.exists({ _id: folder, user: req.user._id }))) throw new HttpError(404, 'Папка не найдена');

    let raw: unknown[] = [];
    if (b.format === 'json') {
      try {
        const parsed = JSON.parse(b.content);
        raw = Array.isArray(parsed) ? parsed : parsed.words;
      } catch {
        throw new HttpError(400, 'Не удалось прочитать JSON');
      }
    } else {
      const rows = parseCsv(b.content);
      if (!rows.length) throw new HttpError(400, 'Пустой файл');
      const header = rows[0].map((h) => h.trim());
      const hasHeader = header.includes('text');
      const cols = hasHeader ? header : ['text', 'translation'];
      raw = (hasHeader ? rows.slice(1) : rows).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]?.trim() ?? ''])));
    }
    if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, 'В файле нет слов');
    if (raw.length > 2000) throw new HttpError(400, 'Не больше 2000 слов за один раз');

    const docs: Record<string, unknown>[] = [];
    let skipped = 0;
    const seen = new Set<string>();
    for (const item of raw) {
      const p = importWord.safeParse(item);
      if (!p.success) { skipped++; continue; }
      const w = p.data;
      const language = w.language && (LANGUAGE_CODES as string[]).includes(w.language) ? w.language : fallbackLang;
      const textKey = makeTextKey(w.text);
      const sig = `${language}:${textKey}`;
      if (seen.has(sig)) { skipped++; continue; }
      seen.add(sig);
      const tags = typeof w.tags === 'string' ? w.tags.split(/[;|]/).map((t) => t.trim()).filter(Boolean) : w.tags ?? [];
      docs.push({
        user: req.user._id, language, text: w.text, textKey, folder,
        translation: w.translation ?? '', meaning: w.meaning ?? '', partOfSpeech: w.partOfSpeech ?? '',
        transcription: w.transcription ?? '', grammar: w.grammar ?? '', usage: w.usage ?? '', notes: w.notes ?? '',
        examples: w.examples ?? [], synonyms: w.synonyms ?? [], tags: tags.slice(0, 10),
        analyzed: Boolean(w.meaning || w.grammar),
      });
    }

    let imported = 0;
    if (docs.length) {
      try {
        const r = await Word.insertMany(docs, { ordered: false });
        imported = r.length;
      } catch (e) {
        const err = e as { insertedDocs?: unknown[]; result?: { insertedCount?: number } };
        imported = err.insertedDocs?.length ?? err.result?.insertedCount ?? 0; // часть слов могла уже существовать
      }
    }
    res.json({ imported, skipped: skipped + (docs.length - imported) });
  })
);

export default router;
