import { NextFunction, Request, RequestHandler, Response } from 'express';
import mongoose from 'mongoose';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

export function objectId(id: unknown): mongoose.Types.ObjectId {
  if (typeof id !== 'string' || !mongoose.isValidObjectId(id)) throw new HttpError(400, 'Некорректный идентификатор');
  return new mongoose.Types.ObjectId(id);
}

export function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
