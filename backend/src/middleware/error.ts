import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import multer from 'multer';
import { HttpError } from '../lib/http';
import { isProd } from '../config';

export function notFound(_req: Request, res: Response) {
  res.status(404).json({ error: 'Не найдено' });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return res.status(400).json({
      error: `Некорректные данные${first ? `: ${first.path.join('.')} — ${first.message}` : ''}`,
      code: 'VALIDATION',
      issues: err.issues,
    });
  }
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Файл слишком большой' : 'Ошибка загрузки файла' });
  }
  const e = err as { code?: number; name?: string; message?: string };
  if (e?.code === 11000) return res.status(409).json({ error: 'Такая запись уже существует', code: 'DUPLICATE' });
  if (e?.name === 'CastError') return res.status(400).json({ error: 'Некорректный идентификатор' });
  console.error(err);
  res.status(500).json({ error: isProd ? 'Ошибка сервера' : e?.message || 'Ошибка сервера' });
}
