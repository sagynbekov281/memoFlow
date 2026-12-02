import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { config } from '../config';
import { RefreshToken } from '../models/RefreshToken';
import { HttpError } from './http';

export async function issueTokens(userId: string) {
  const accessToken = jwt.sign({ sub: userId }, config.JWT_ACCESS_SECRET, {
    expiresIn: config.ACCESS_TTL as jwt.SignOptions['expiresIn'],
  });
  const jti = randomUUID();
  const refreshToken = jwt.sign({ sub: userId, jti }, config.JWT_REFRESH_SECRET, {
    expiresIn: `${config.REFRESH_TTL_DAYS}d` as jwt.SignOptions['expiresIn'],
  });
  await RefreshToken.create({
    user: userId,
    jti,
    expiresAt: new Date(Date.now() + config.REFRESH_TTL_DAYS * 24 * 3600 * 1000),
  });
  return { accessToken, refreshToken };
}

export function verifyAccess(token: string): string {
  try {
    const p = jwt.verify(token, config.JWT_ACCESS_SECRET) as jwt.JwtPayload;
    return String(p.sub);
  } catch {
    throw new HttpError(401, 'Сессия истекла', 'TOKEN_EXPIRED');
  }
}

export async function rotateRefresh(token: string) {
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.JWT_REFRESH_SECRET) as jwt.JwtPayload;
  } catch {
    throw new HttpError(401, 'Войдите заново', 'REFRESH_INVALID');
  }
  const found = await RefreshToken.findOneAndDelete({ jti: payload.jti, user: payload.sub });
  if (!found) {
    // токен уже использован: считаем его скомпрометированным и закрываем все сессии
    await RefreshToken.deleteMany({ user: payload.sub });
    throw new HttpError(401, 'Войдите заново', 'REFRESH_INVALID');
  }
  return { userId: String(payload.sub), ...(await issueTokens(String(payload.sub))) };
}

export async function revokeRefresh(token: string) {
  try {
    const p = jwt.verify(token, config.JWT_REFRESH_SECRET) as jwt.JwtPayload;
    await RefreshToken.deleteOne({ jti: p.jti });
  } catch {
    /* уже недействителен */
  }
}
