export type Rating = 'again' | 'hard' | 'good' | 'easy';
export type WordStatus = 'new' | 'learning' | 'learned';

export interface Srs {
  ease: number;
  interval: number; // дни
  repetitions: number;
  lapses: number;
  dueAt: Date;
  lastReviewedAt: Date | null;
}

const QUALITY: Record<Rating, number> = { again: 1, hard: 3, good: 4, easy: 5 };
const DAY = 24 * 60 * 60 * 1000;

export function initialSrs(now = new Date()): Srs {
  return { ease: 2.5, interval: 0, repetitions: 0, lapses: 0, dueAt: now, lastReviewedAt: null };
}

/** Алгоритм SM-2 с небольшой адаптацией под 4 кнопки. */
export function applyReview(prev: Srs, rating: Rating, now = new Date()): Srs {
  const q = QUALITY[rating];
  let { ease, interval, repetitions, lapses } = prev;

  if (q < 3) {
    repetitions = 0;
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
    interval = 0;
    return { ease, interval, repetitions, lapses, dueAt: new Date(now.getTime() + 10 * 60 * 1000), lastReviewedAt: now };
  }

  if (repetitions === 0) interval = 1;
  else if (repetitions === 1) interval = q === 3 ? 3 : 6;
  else {
    const factor = q === 3 ? 1.2 : q === 5 ? ease * 1.3 : ease;
    interval = Math.max(interval + 1, Math.round(interval * factor));
  }
  repetitions += 1;
  ease = Math.max(1.3, ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  return { ease, interval, repetitions, lapses, dueAt: new Date(now.getTime() + interval * DAY), lastReviewedAt: now };
}

export function statusOf(s: Pick<Srs, 'repetitions' | 'interval' | 'lastReviewedAt'>): WordStatus {
  if (!s.lastReviewedAt) return 'new';
  if (s.repetitions >= 4 && s.interval >= 21) return 'learned';
  return 'learning';
}

/**
 * Умное повторение: учитываем скорость ответа.
 * Медленный правильный ответ считается более слабым, быстрый — более уверенным.
 */
export function adjustRating(rating: Rating, timeMs?: number | null): Rating {
  if (!timeMs || timeMs <= 0 || rating === 'again') return rating;
  if (timeMs > 12000) return rating === 'easy' ? 'good' : rating === 'good' ? 'hard' : rating;
  if (timeMs > 7000 && rating === 'easy') return 'good';
  if (timeMs < 2500 && rating === 'good') return 'easy';
  return rating;
}
