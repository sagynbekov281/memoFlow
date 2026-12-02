import { config } from '../config';
import { bump } from './activity';
import { UserDoc } from '../models/User';

/** Выполняет AI-вызов с учётом суточного лимита. При ошибке лимит возвращается. */
export async function useAi<T>(user: UserDoc, fn: () => Promise<T>): Promise<T> {
  await bump(user, 'aiCalls', 1, config.AI_DAILY_LIMIT);
  try {
    return await fn();
  } catch (e) {
    await bump(user, 'aiCalls', -1).catch(() => undefined);
    throw e;
  }
}
