import { NextFunction, Request, Response } from 'express';
import { HttpError } from '../lib/http';
import { verifyAccess } from '../lib/tokens';
import { User, UserDoc } from '../models/User';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user: UserDoc;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new HttpError(401, 'Нужна авторизация');
    const userId = verifyAccess(header.slice(7));
    const user = await User.findById(userId);
    if (!user) throw new HttpError(401, 'Пользователь не найден');
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}
