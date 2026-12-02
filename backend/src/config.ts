import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI обязателен'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET минимум 16 символов'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET минимум 16 символов'),
  ACCESS_TTL: z.string().default('15m'),
  REFRESH_TTL_DAYS: z.coerce.number().default(60),
  CORS_ORIGINS: z.string().default('*'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  YANDEX_DICTIONARY_API_KEY: z.string().optional(),
  KOREAN_DICTIONARY_API_KEY: z.string().optional(),
  STT_API_KEY: z.string().optional(),
  STT_BASE_URL: z.string().default('https://api.openai.com/v1'),
  STT_MODEL: z.string().default('whisper-1'),
  AI_DAILY_LIMIT: z.coerce.number().default(200),
  STT_DAILY_LIMIT: z.coerce.number().default(60),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Ошибка конфигурации (.env):');
  for (const i of parsed.error.issues) console.error(` - ${i.path.join('.')}: ${i.message}`);
  process.exit(1);
}

export const config = parsed.data;
export const isProd = config.NODE_ENV === 'production';
