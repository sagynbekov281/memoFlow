import { getLanguage } from './languages';

/** Приводит текст к виду для сравнения: регистр, пунктуация, (опционально) диакритика. */
export function normalize(s: string, stripMarks = true): string {
  let t = s.normalize('NFKD').toLowerCase();
  if (stripMarks) t = t.replace(/(?<=[\p{Script=Latin}\p{Script=Arabic}])\p{M}+/gu, '');
  t = t.normalize('NFC');
  return t.replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function levenshtein(a: string[], b: string[]): number {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Похожесть двух строк от 0 до 1 по символам. */
export function similarity(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const max = Math.max(x.length, y.length);
  if (max === 0) return 1;
  return 1 - levenshtein(x, y) / max;
}

/** Разбивает текст на слова (для китайского и японского — на символы). */
export function tokenize(text: string, lang: string): string[] {
  const noSpaces = getLanguage(lang).noSpaces;
  if (noSpaces) {
    return Array.from(text).filter((c) => /[\p{L}\p{N}]/u.test(c));
  }
  return text
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);
}

export type TokenStatus = 'ok' | 'close' | 'bad' | 'missing';
export interface TokenResult {
  expected: string;
  heard: string | null;
  similarity: number;
  status: TokenStatus;
}

function statusOf(sim: number, strict: boolean): TokenStatus {
  if (sim >= (strict ? 1 : 0.85)) return 'ok';
  if (sim >= 0.6) return 'close';
  return 'bad';
}

/**
 * Выравнивает слова, которые должны были прозвучать, со словами, которые услышали.
 * score — от 0 до 100.
 */
export function compareTexts(expected: string, heard: string, lang: string, strict = false) {
  const marks = !strict;
  const exp = tokenize(expected, lang);
  const got = tokenize(heard, lang);
  const ne = exp.map((t) => normalize(t, marks));
  const ng = got.map((t) => normalize(t, marks));
  const n = exp.length;
  const m = got.length;

  const cost = (i: number, j: number) => 1 - similarity(ne[i], ng[j]);
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) d[i][0] = i;
  for (let j = 1; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost(i - 1, j - 1));

  const tokens: TokenResult[] = [];
  let i = n;
  let j = m;
  while (i > 0) {
    if (j > 0 && Math.abs(d[i][j] - (d[i - 1][j - 1] + cost(i - 1, j - 1))) < 1e-9) {
      const sim = similarity(ne[i - 1], ng[j - 1]);
      tokens.push({ expected: exp[i - 1], heard: got[j - 1], similarity: sim, status: statusOf(sim, strict) });
      i--;
      j--;
    } else if (Math.abs(d[i][j] - (d[i - 1][j] + 1)) < 1e-9) {
      tokens.push({ expected: exp[i - 1], heard: null, similarity: 0, status: 'missing' });
      i--;
    } else {
      j--; // лишнее услышанное слово
    }
  }
  tokens.reverse();
  const sum = tokens.reduce((s, t) => s + t.similarity, 0);
  const denom = Math.max(n, m, 1);
  const score = n === 0 ? 0 : Math.round((sum / denom) * 100);
  return { score, tokens };
}
